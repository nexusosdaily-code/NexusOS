<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io) -->

> **License:** GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`, see root `LICENSE`). Copyright (C) 2026 Te Rata Pou / NexusOS.
# Exact 51-Dimensional Spectral-Gap State-Space Encoding in IEEE-754 Binary64: Architecture, Orthogonal Subspaces, and Integration with Post-Quantum Protocols

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25299578.svg)](https://doi.org/10.5281/zenodo.25299578) [![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25362862.svg)](https://doi.org/10.5281/zenodo.25362862)

> **Published Series Navigation:** This 13 Dec 2026 foundation paper is followed by two archived Zenodo preprints:
> 1. **Comparative Architecture & Five-Layer Stack (16 Dec 2026):** [Zenodo DOI `10.5281/zenodo.25299578`](https://doi.org/10.5281/zenodo.25299578) · [Read in-repo (`docs/wls-spectral-gap-comparative-paper.md`)](./wls-spectral-gap-comparative-paper.md)
> 2. **Follow-Up Engineering Realization & WLS-Native Self-Verification (18 Dec 2026):** [Zenodo DOI `10.5281/zenodo.25362862`](https://doi.org/10.5281/zenodo.25362862) · [Read in-repo (`docs/wls-spectral-gap-followup-paper.md`)](./wls-spectral-gap-followup-paper.md) · [Scientific Attribution Disclosure](./scientific-attribution-and-prior-art-disclosure.md)

**Document type:** Technical Preprint / Engineering Paper (not externally peer-reviewed)  
**Date:** 13 December 2026  
**Project:** NexusOS / WavelengthScript (`wnsp.io`)  
**Attribution:** Research direction and conceptual framing by Te Rata Pou (Founder, NexusOS); mathematical formalization, reference implementation (`WLS_SPECTRAL_GAP/1`), and automated verification drafted in collaboration with Replit Agent.

---

## Abstract

Software systems that represent text and protocol symbols as visible-spectrum wavelengths (380 nm to 780 nm) typically quantize characters into a coarse 128-bin grid (3.125 nm per bin), consuming only 7 bits of information inside each 64-bit IEEE-754 binary64 floating-point number while leaving the majority of the significand unused. We formalize **WLS_SPECTRAL_GAP/1**, a deterministic, bijective encoding that reclaims **44 exact binary64 bits** inside every 3.125 nm gap using a uniform sub-step of $2^{-43}\text{ nm}$. Across all 128 bins, this yields $128 \times 2^{44} = 2^{51} = 2{,}251{,}799{,}813{,}685{,}248$ (2.25 quadrillion) exact, non-overlapping wavelength states strictly within $[380, 780)\text{ nm}$ with zero rounding drift.

We show that this construction forms a **51-dimensional binary information state space** $\{0,1\}^{51}$ that can be partitioned into structurally orthogonal subspaces—analogous in software to orthogonal axes in Hilbert space—without modifying legacy 128-bin wavelength addresses or saved proofs. We implement and test three concrete applications inside NexusOS: (1) single-wavelength lossless encoding of all 1,114,112 Unicode scalar values together with 4-bit lane tags and 19-bit sequence indices (resolving the order-insensitivity of averaged spectral anchors), (2) a deterministic 6-wavelength visual and bit-exact representation of 256-bit SHA-256 public-key fingerprints integrated into Wave Vault for out-of-band key verification, and (3) an HKDF-SHA256 keyed spectral carrier for arbitrary or post-quantum-encrypted byte streams. Crucially, we maintain a strict architectural boundary: `WLS_SPECTRAL_GAP/1` is an encoding and representation layer, **not** an encryption cipher; confidentiality, integrity, and authenticity remain 100% delegated to X-Wing (ML-KEM-768 + X25519), AES-256-GCM, ML-DSA-65, and SHA-256.

---

## 1. Introduction and Motivation

In NexusOS and WavelengthScript, the canonical CE128 character table divides the visible optical band $[380, 780)\text{ nm}$ (span $400\text{ nm}$) into $128$ equal bins of width:

$$\Delta\lambda = \frac{780 - 380}{128} = 3.125\text{ nm} = \frac{25}{8}\text{ nm} = 25 \cdot 2^{-3}\text{ nm}$$

Two practical limitations arise from using only the 128 bin origins $\lambda_b = 380 + 3.125\,b$ ($b \in \{0, \dots, 127\}$):

1. **Under-utilized 64-bit representation:** Storing $\lambda_b$ in a standard JavaScript/IEEE-754 binary64 number allocates 64 bits (8 bytes) in memory to carry only 7 bits of information.
2. **Multi-frame expansion and order blindness:** Full Unicode characters outside 7-bit ASCII require 2 to 4 separate UTF-8 coordinate frames (`ce-utf8-coordinate-v1`), and averaged wavelength anchors ($\bar{\lambda} = \frac{1}{n}\sum \lambda_i$) are invariant under character permutation (anagrams collide).

This paper investigates a simple question: *how many exact, non-overlapping binary states can be packed inside each 3.125 nm gap of a standard 64-bit floating-point wavelength number, and how can that state space be structured usefully alongside modern post-quantum cryptography?*

---

## 2. Exact IEEE-754 Binary64 Construction

### 2.1 Precision Floor Across $[380, 780)\text{ nm}$

An IEEE-754 binary64 number has a 53-bit significand (1 implicit leading bit + 52 explicit fraction bits). For any finite positive value $x \in [2^e, 2^{e+1})$, the unit in the last place (ULP) is:

$$\operatorname{ulp}(x) = 2^{e - 52}$$

Across the visible band $[380, 780)\text{ nm}$:
- For $x \in [380, 512)$, $e = 8$, so $\operatorname{ulp}(x) = 2^{-44}\text{ nm}$.
- For $x \in [512, 780)$, $e = 9$, so $\operatorname{ulp}(x) = 2^{-43}\text{ nm}$.

The coarsest uniform spacing across the entire band is therefore $\delta = 2^{-43}\text{ nm} \approx 1.13687 \times 10^{-13}\text{ nm}$.

### 2.2 Bijection Theorem

**Theorem 1 (Exact 51-Bit Spectral-Gap Bijection).** *Define the packing map $P : \{0,\dots,127\} \times \{0,\dots,2^{44}-1\} \to [380, 780)$ by:*

$$P(b, g) = (380 + 3.125\,b) + g \cdot 2^{-43}$$

*Then in IEEE-754 binary64 arithmetic:*
1. *Every output $P(b, g)$ is computed with **zero rounding error**.*
2. *Every output satisfies $\lambda_b \le P(b, g) < \lambda_b + 2 < \lambda_b + 3.125$, so it remains strictly inside its parent 3.125 nm bin.*
3. *$P$ is strictly injective across all $128 \times 2^{44} = 2^{51} = 2{,}251{,}799{,}813{,}685{,}248$ pairs, with an exact inverse:*

$$b = \left\lfloor \frac{\lambda - 380}{3.125} \right\rfloor, \qquad g = (\lambda - (380 + 3.125\,b)) \cdot 2^{43}$$

**Proof sketch.**
- Because $380$ is an integer and $3.125 = 25 \cdot 2^{-3}$, $\lambda_b = 380 + 3.125\,b$ is an exact integer multiple of $2^{-3}$ and therefore an exact integer multiple of $2^{-43}$.
- Because $0 \le g \le 2^{44} - 1 < 2^{53}$, $g$ is exact in binary64, and multiplying by $2^{-43}$ adjusts only the exponent, yielding an exact multiple of $2^{-43}$ strictly less than $2^{44} \cdot 2^{-43} = 2.0 < 3.125$.
- Consequently, $P(b, g) = \lambda_b + g \cdot 2^{-43}$ is an exact integer multiple of $2^{-43}$ bounded above by $776.875 + 2 = 778.875 < 780 < 2^{10}$. Its binary representation spans at most bit positions $2^9$ down to $2^{-43}$, which requires at most $9 - (-43) + 1 = 53$ significant bits—fitting exactly inside binary64 without rounding.
- Since $0 \le g \cdot 2^{-43} < 2 < 3.125$, $\lfloor (P(b,g) - 380)/3.125 \rfloor = b$ exactly. Subtracting the exact base $\lambda_b$ recovers $g \cdot 2^{-43}$ exactly (no cancellation error since both operands are exact multiples of $2^{-43}$), and multiplying by $2^{43}$ recovers the exact integer $g$. $\blacksquare$

### 2.3 Fail-Closed Decoding

Because the valid sub-grid occupies $[0, 2 - 2^{-43}]\text{ nm}$ inside each $3.125\text{ nm}$ bin and steps by $2^{-43}\text{ nm}$, the decoder rejects:
- any non-finite number or wavelength outside $[380, 780)\text{ nm}$,
- any offset $\ge 2\text{ nm}$ inside a bin,
- any off-grid value where $(\lambda - \lambda_b) \cdot 2^{43}$ is not an exact integer in $[0, 2^{44} - 1]$ (for example, a half-ULP perturbation of $2^{-44}\text{ nm}$ at the violet end).

---

## 3. 51-Dimensional Information State Space and Orthogonal Subspaces

Every packed wavelength corresponds bijectively to a 51-bit vector $v \in \{0,1\}^{51}$:

$$v = (b_6, \dots, b_0 \;\|\; g_{43}, \dots, g_0)$$

Viewed geometrically, $\{0,1\}^{51}$ is a **51-dimensional binary hypercube** containing $2^{51}$ distinct vertices. Partitioning the 51 coordinate axes into disjoint bit ranges defines **structurally orthogonal subspaces**: modifying any coordinate in one subspace produces zero spillover into any other subspace.

In software, this mirrors the conceptual role of orthogonal basis axes in Hilbert space ($\langle \Psi_i | \Psi_j \rangle = 0$), while remaining strictly an **information-theoretic and discrete-software structure** rather than a claim of physical quantum superposition in silicon memory.

---

## 4. Concrete Implementations in NexusOS (`WLS_SPECTRAL_GAP/1`)

All three constructions below are implemented in `shared/wls-spectral-gap.ts` and verified by `artifacts/api-server/server/wls-spectral-gap.test.ts` without modifying legacy CE128 tables, account addresses, saved proofs, or frozen `WLS_PQ_ENVELOPE/1` and `/2` wire formats.

### 4.1 Single-Wavelength Full Unicode with Lane and Order Metadata

The 44 gap bits are partitioned into three disjoint subspaces alongside the 7-bit CE128 bin:

| Subspace | Width | Range | Role |
|---|---:|---:|---|
| CE128 Band (`bin`) | 7 bits | 0 – 127 | Base wavelength bin (`codePoint % 128`); preserves ASCII CE128 colours |
| Unicode Scalar (`codePoint`) | 21 bits | `U+0000` – `U+10FFFF` | Exact loss-free Unicode character (rejects unpaired surrogates) |
| Lane Identifier (`laneId`) | 4 bits | 0 – 15 | Structural lane tag (e.g., file, notes, control, call, livestream) |
| Sequence Tag (`sequenceTag`) | 19 bits | 0 – 524,287 | Optional character position index |

**Properties achieved:**
- Every Unicode character—including Māori macrons, Greek, CJK, ancient scripts above `U+FFFF`, and emoji—maps to **one** 64-bit wavelength instead of 2 to 4 UTF-8 frames.
- Flooring to the 3.125 nm grid recovers the exact legacy CE128 bin.
- Enabling `includePosition: true` breaks permutation collisions: `"abc"` and `"cba"` preserve the same CE128 bins yet yield distinct spectral averages.

### 4.2 Deterministic 6-Wavelength SHA-256 Key Check (Integrated into Wave Vault)

A 256-bit SHA-256 public-key fingerprint (such as a published X-Wing `kemKeyId`) packs into **6 exact 51-bit spectral-gap wavelengths** ($6 \times 51 = 306\text{ bits} = 256\text{ digest bits} + 50\text{ zero padding bits}$):

- `encodeKeyCheckToSpectralGap(hexDigest)` maps any 64-character hex SHA-256 digest deterministically to 6 wavelengths and 6 CE128 bins.
- `decodeKeyCheckFromSpectralGap(wavelengths)` recovers the exact 64-character hex digest bit-for-bit, failing closed if any of the 50 trailing padding bits is non-zero.
- In Wave Vault (`artifacts/nexusos/src/components/spectral-gap-key-check.tsx` and `artifacts/nexusos/src/pages/wave-vault.tsx`), both the owner's key card and the recipient key verification panel display these 6 colour swatches and wavelengths so two participants can compare keys out of band to detect directory key substitution.

### 4.3 HKDF-SHA256 Keyed Spectral Carrier for Encrypted Byte Streams

`encodeBytesToSpectralCarrier` and `decodeBytesFromSpectralCarrier` pack arbitrary byte sequences (including already-encrypted `X-Wing + AES-256-GCM` ciphertext) into 51-bit wavelength streams. When a 32-byte `carrierKey` and `context` string are supplied, each 51-bit slot is XOR-masked with a deterministic HKDF-SHA256 stream (`NEXUS-WLS-SPECTRAL-GAP/1 carrier-mask|<context>|<block>`).

**Honest efficiency trade-off:**
- Where an application **already** stores or transmits 64-bit wavelength numbers, reclaiming the 44 gap bits adds 5.5 bytes of structured capacity per wavelength at **zero additional memory cost** (raising useful payload from 0.875 bytes to 6.375 bytes inside the same 8-byte binary64 value).
- Where an application transmits raw binary streams (such as large P2P video files), wrapping raw bytes into 64-bit wavelength numbers adds an overhead of $64/51 - 1 \approx 25.5\%$ because 13 bits per binary64 value are consumed by the IEEE-754 sign, exponent, and range headroom. It is therefore not data compression.

---

## 5. Security Architecture and Threat-Model Boundaries

We state the cryptographic boundary explicitly to prevent overclaiming:

1. **Not an encryption cipher:** A 51-bit state space ($2^{51}$ states) is far too small for symmetric key security (modern symmetric security requires 128–256 bits). `WLS_SPECTRAL_GAP/1` provides **structural encoding, visual key-check representation, and keyed spectral carriage**—never confidentiality or authenticity on its own.
2. **Real cryptographic lock unchanged:** All secrecy, authentication, forward secrecy, and lane isolation in NexusOS remain enforced by **X-Wing (ML-KEM-768 + X25519)**, **AES-256-GCM**, **ML-DSA-65**, **SHA-256**, and **WLS_P2P_CONTENT_CHANNELS/1** (separate domain-separated AES-256-GCM keys per channel).
3. **Directory threat model:** Wave Vault's 6-wavelength spectral key check helps users detect a substituted key out of band, but does not by itself eliminate directory equivocation or web-served JavaScript trust. Closing those threats requires an append-only Merkle **Key Transparency log** verified offline (e.g., via `wls-verify.live` and independent witnesses) and independently distributed client binaries, while keeping epoch-rotated forward secrecy decoupled inside the v2 ratchet.

---

## 6. Verification Summary

All automated checks were executed against the workspace implementation on 12–13 December 2026:

- **Unit and property tests (`artifacts/api-server/server/wls-spectral-gap.test.ts`):** 15 / 15 passed, verifying exact zero-drift round-trips across all 128 bins (including adjacent 44-bit states at bin 127 near 780 nm), fail-closed rejection of out-of-range/off-grid wavelengths, single-wavelength Unicode round-trips across ASCII, Māori macrons, Greek, CJK, ancient scripts, and emoji, permutation sensitivity, 6-wavelength SHA-256 key-check bit-exactness and 1-bit flip sensitivity, and keyed/unkeyed spectral carrier round-trips with non-zero padding rejection.
- **UI integration tests (`artifacts/nexusos/src/pages/wave-vault-key-guidance.test.tsx`):** 10 / 10 passed.
- **Type safety and provenance (`tsc --noEmit`, `check:development-record`, `scripts/wls-stage0-inventory.test.ts`):** 0 TypeScript errors; development record consistent; 16 / 16 Stage 0 inventory tests passed.
- **Physical-device P2P context:** Separately recorded in `docs/p2p-file-exchange.md` (five live sessions on `wnsp.io` between Windows PC Chrome and Android Chrome across home Wi-Fi and mobile data, including an 11 min 52 s 59.5 MB phone recording and a 4 min 42 s simultaneous two-way PC recording with playback). Note: the signed-in Wave Vault spectral key-check UI was verified via automated component tests, not yet via a live signed-in browser screenshot.

---

## 7. Limitations and Future Work

- **Software model only:** This paper does not claim physical optical-hardware demonstration of $2^{-43}\text{ nm}$ laser resolution; physical optical channels are bounded by laser linewidth, detector resolution, and time-frequency uncertainty.
- **Not for safety-critical control:** While the hierarchical highway-and-lanes grammar (band → lane → sequence → payload) can organize human coordination channels across domains, browser-based web software is not certified for safety-critical infrastructure control (aviation, rail signalling, maritime navigation, or emergency dispatch).
- **Planned future steps (subject to founder approval):**
  1. Offline verification of `WLS_SPECTRAL_GAP/1` 6-wavelength key checks inside the independent static verifier (`wls-verify.live`).
  2. Extending the `WLS_P2P_CONTENT_CHANNELS/1` sealed-lane pattern to messaging, video calling, and private livestreams.
  3. Designing an append-only Merkle Key Transparency log so public-key discovery can be witnessed independently without altering the X-Wing/AES-GCM epoch ratchet.
