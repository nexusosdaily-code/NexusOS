# WavelengthScript Multi-Coordinate Hilbert Tuples & Bijection Specification (`WLS_SPECTRAL_GAP_TUPLES/1`)

**Status:** Open Software Specification (Stage 3)  
**Date:** 16 December 2026  
**Project:** NexusOS / WavelengthScript (`wnsp.io`)  
**Frozen Dependencies:** `WLS_SPECTRAL_GAP/1` (`shared/wls-spectral-gap.ts`), `WLS_SPECTRAL_GAP/2` (`shared/wls-spectral-gap-v2.ts`)  
**Reference Modules:**
- Encoder / Typed `Float64Array` Frames: `shared/wls-spectral-gap-tuples.ts`
- Independent Clean-Room Verifier (zero shared imports): `shared/wls-spectral-gap-clean-verifier.ts`
- Deterministic Golden Vectors: `docs/wls-spectral-gap-bijection-vectors.json`
- Vector Generator / Checker: `scripts/wls-spectral-gap-bijection-vectors.ts`

---

## 1. Purpose and Design Rationale

`WLS_SPECTRAL_GAP/1` defines a uniform 51-bit wavelength scalar across the visible band $[380, 780)\text{ nm}$ using a constant sub-step of $2^{-43}\text{ nm}$ inside each of the 128 CE128 bins ($3.125\text{ nm}$ per bin). Keeping the wavelength scalar uniform across the entire band avoids fragile variable-width IEEE-754 exponent tricks (where $[380, 512)\text{ nm}$ has $2^{-44}\text{ nm}$ ULP while $[512, 780)\text{ nm}$ has $2^{-43}\text{ nm}$ ULP).

`WLS_SPECTRAL_GAP_TUPLES/1` layers exact fixed-width optical mode coordinates for Orbital Angular Momentum (OAM), polarisation, and propagation direction on top of that uniform 51-bit wavelength scalar:

$$(\lambda,\; m,\; p,\; \pm\hat{k}) \;\in\; \Lambda_{51} \times \{0, \dots, 49\} \times \{\text{"H"}, \text{"V"}\} \times \{\text{"+k"}, \text{"-k"}\}$$

without modifying any frozen `WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, CE128 account address, saved ledger anchor, or `WLS_PQ_ENVELOPE/1` / `/2` wire format.

---

## 2. Exact Fixed-Width Coordinate & Bit Layout

### 2.1 Uniform 51-Bit Wavelength Scalar ($\lambda$)

| Field | Width | Range | Rule |
|---|---:|---:|---|
| CE128 bin (`bin`) | 7 bits | `0..127` | $\lambda_b = 380 + 3.125\,b$ |
| Sub-grid offset (`gapValue`) | 44 bits | `0..2^44 - 1` | $\lambda = \lambda_b + \text{gapValue} \cdot 2^{-43}$ |
| Total wavelength states | **51 bits** | $2^{51} = 2{,}251{,}799{,}813{,}685{,}248$ | Strictly inside $[\lambda_b,\; \lambda_b + 2)$ nm |

### 2.2 Auxiliary Optical-Mode Byte (`auxByte`, 8 bits)

| Bit Positions | Field | Width | Valid Domain | Reserved / Fail-Closed |
|---|---|---:|---|---|
| `bits 7..2` | OAM mode (`m`) | 6 bits | `0..49` (`OAM_MODES = 50`) | `50..63` **MUST fail closed** |
| `bit 1` | Polarisation (`p`) | 1 bit | `0 = "H"`, `1 = "V"` | — |
| `bit 0` | Direction (`±k̂`) | 1 bit | `0 = "+k"`, `1 = "-k"` | — |

$$\text{auxByte} = (m \ll 2) \mid (p_{\text{bit}} \ll 1) \mid d_{\text{bit}} \;\in\; \{0, \dots, 199\}$$

- Valid auxiliary states: $50 \times 2 \times 2 = 200$ (`0x00..0xc7`).
- Values `200..255` (`0xc8..0xff`) correspond to reserved OAM modes `50..63` and **MUST** fail closed.

### 2.3 Canonical Encodings

1. **59-Bit Canonical Unsigned Integer (`packed59: bigint`)**
   - `bits 58..8` (51 bits): `wavelength51 = (BigInt(bin) << 44n) | gapValue`
   - `bits  7..0` (8 bits): `auxByte` (`0..199`)
   - Total exact valid Hilbert tuple states:
     $$2^{51} \times 200 = 450{,}359{,}962{,}737{,}049{,}600 \;\approx\; 4.5036 \times 10^{17}$$
   - Any negative value, value $\ge 2^{59}$, or reserved `auxByte >= 200` fails closed.

2. **9-Byte Canonical Binary Tuple (`HILBERT_TUPLE_BYTES = 9`)**
   - `bytes 0..7`: IEEE-754 binary64 little-endian `lambdaNm`
   - `byte  8`   : `auxByte` (`uint8`, `0..199`)

3. **Zero-Copy Typed `Float64Array` Frame (`HilbertTupleFrame`, stride = 4)**
   - Contiguous `Float64Array` with 4 elements per tuple: `[lambdaNm, oam, polBit, dirBit]`.
   - Every element is an exact IEEE-754 binary64 value; `-0`, `NaN`, `±Infinity`, fractional values, off-grid wavelengths, and out-of-range coordinates fail closed.
   - Zero-copy binary buffer (`WLSHT001`):
     - `bytes 0..7`  : ASCII magic `"WLSHT001"`
     - `bytes 8..11` : `tupleCount` (`uint32` LE, `1..65536`)
     - `bytes 12..15`: `reserved = 0` (`uint32` LE, non-zero fails closed)
     - `bytes 16..`  : contiguous `Float64Array` payload (`tupleCount * 4 * 8` bytes, 8-byte aligned)
   - Domain-separated SHA-256 structural anchor:
     `SHA-256("WLS_SPECTRAL_GAP_TUPLE_FRAME_ANCHOR/1\0" || uint32LE(tupleCount) || tupleBytes[0] || ... || tupleBytes[N-1])`.

---

## 3. Mathematical Bijection Proof Summary

### 3.1 IEEE-754 Binary64 ULP Bounds Across $[380, 780)\text{ nm}$

In IEEE-754 binary64 (53-bit significand), for $x \in [2^e, 2^{e+1})$, $\operatorname{ulp}(x) = 2^{e - 52}$:

- **Lower band $[380, 512)\text{ nm}$:** $e = 8$ (biased exponent `1031`), $\operatorname{ulp}(x) = 2^{-44}\text{ nm}$. Every exact multiple of $2^{-43}\text{ nm}$ has least-significant mantissa bit `0`. Any odd mantissa bit represents a half-step ($2^{-44}\text{ nm}$) perturbation and is rejected fail-closed.
- **Upper band $[512, 780)\text{ nm}$:** $e = 9$ (biased exponent `1032`), $\operatorname{ulp}(x) = 2^{-43}\text{ nm}$. Every representable binary64 value is an exact integer multiple of $2^{-43}\text{ nm}$.

### 3.2 The 512 nm Exponent Transition (Bin 42)

Bin 42 has base wavelength $\lambda_{42} = 380 + 42 \times 3.125 = 511.25\text{ nm}$ and upper valid sub-grid bound $513.25 - 2^{-43}\text{ nm}$, so **Bin 42 straddles the $512.0\text{ nm}$ IEEE-754 exponent boundary**:

- Exact transition index: $\text{gapValue}_{512} = (512.0 - 511.25) \cdot 2^{43} = 0.75 \cdot 2^{43} = 3 \cdot 2^{41} = \text{0x60000000000}$ (`6,597,069,766,656`).
- At `gapValue = 0x60000000000 - 1`: $\lambda = 512 - 2^{-43}\text{ nm}$ (`0x407ffffffffffffe`, $e = 8$). Adding $2^{-44}\text{ nm}$ produces `0x407fffffffffffff`, which is a distinct binary64 value that **fails closed**.
- At `gapValue = 0x60000000000`: $\lambda = 512.0\text{ nm}$ (`0x4080000000000000`, $e = 9$).
- At `gapValue = 0x60000000000 + 1`: $\lambda = 512 + 2^{-43}\text{ nm}$ (`0x4080000000000001`, $e = 9$).

### 3.3 Bijection & Clean-Room Verification

1. **Injectivity & Strict Monotonicity:** For all valid $(b_1, g_1) < (b_2, g_2)$ in lexicographic order, $P(b_1, g_1) < P(b_2, g_2)$ strictly in IEEE-754 binary64 because $0 \le g \cdot 2^{-43} \le 2 - 2^{-43} < 3.125$ leaves a $1.125\text{ nm}$ guard band before $\lambda_{b+1}$.
2. **Surjectivity onto the Valid Grid:** Every valid 59-bit tuple integer maps to a unique 9-byte record and unique 4-element `Float64Array` tuple, and every valid on-grid record decodes back to the exact original integer.
3. **Independent Clean-Room Verification:** `shared/wls-spectral-gap-clean-verifier.ts` has **zero imports** from any encoder or workspace file. Instead of floating-point arithmetic, it extracts raw 64-bit IEEE-754 bit fields `(sign, biasedExponent, mantissa)` and performs exact `BigInt` Euclidean division by $25 \cdot 2^{40}$ ($3.125 \cdot 2^{43}$). It passes 100% of `docs/wls-spectral-gap-bijection-vectors.json` and rejects 100% of negative/mutated vectors.

---

## 4. Software-Encoding vs. Cryptography Boundary

This boundary is strict and non-negotiable:

1. **Not a cipher:** `WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, and `WLS_SPECTRAL_GAP_TUPLES/1` are deterministic software coordinate encodings and structural representations — **never** encryption, key agreement, or message authentication.
2. **Real cryptography remains unchanged:** All confidentiality, authenticity, forward secrecy, and tamper resistance remain 100% owned by:
   - **X-Wing** (`ML-KEM-768 + X25519`) for post-quantum hybrid key encapsulation,
   - **AES-256-GCM** for authenticated encryption,
   - **ML-DSA-65** for post-quantum digital signatures,
   - **SHA-256** / **HKDF-SHA256** for integrity digests and domain-separated key derivation.
3. **Frozen format preservation:** Legacy CE128 account addresses, saved ledger anchors, `WLS_SPECTRAL_GAP/1`, `WLS_SPECTRAL_GAP/2`, and `WLS_PQ_ENVELOPE/1` & `/2` remain completely untouched.

---

## 5. Photonic-Hardware Roadmap Alignment

- **Honest status disclosure:** This specification defines a **software mathematical model** over IEEE-754 binary64 and typed arrays. It is **not** a claim of physical optical hardware capacity, demonstrated photonic switching, or $2^{-43}\text{ nm}$ physical laser resolution. Physical optical channels are bounded by laser linewidth, dispersion, detector resolution, and time-frequency uncertainty.
- **Architectural alignment:** Keeping $\lambda$ as a uniform fixed-width scalar while representing OAM ($m \in \{0..49\}$), polarisation ($p \in \{\text{H}, \text{V}\}$), and propagation direction ($\pm\hat{k} \in \{\text{+k}, \text{-k}\}$) as explicit, orthogonal fixed-width coordinates mirrors the four degrees of freedom (`WDM × OAM × Polarisation × Direction`) used across `shared/wnsp-model.ts` and `shared/wls-pq-envelope-v2.ts`. Future hardware transceivers or optical simulators can quantize or map the `(λ, m, p, ±k̂)` coordinate fields to physical channel grids without rewriting the tuple schema or coupling mode coordinates to floating-point exponent quirks.
