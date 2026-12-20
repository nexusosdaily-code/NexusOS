# Q51 Math & Variable Squeezing Profiles — Dedicated Digital Hardware (FPGA) Validation Specification & Provisional BOM

**Status:** Draft Engineering Specification & Provisional Costed BOM (Not a Procurement Release, Not a Completed Board Build)  
**Date:** 20 December 2026  
**Project:** NexusOS / WavelengthScript (`https://wnsp.io`)  
**Scope:** Independent, bit-exact validation of the **Q51 51-bit IEEE-754 `binary64` bijection**, **4-bit orthogonal lane framing**, **variable squeezing profiles (`r = 0, 1, 2`)**, **fail-closed error rejection**, and **invertible `Q51 × Q51` two-mode Boolean mixing** on dedicated digital silicon (**FPGA**).

---

## 1. Honest Engineering & Scientific Boundaries

Aligned with `docs/HARDWARE_ENGINEERING_REVIEW.md`, `docs/RESEARCH_STATUS.md`, and `docs/prior-art-q51-engineering-bridge.md`:

1. **Digital silicon validation, not photonic laser hardware:** This specification validates deterministic digital logic on a commercial off-the-shelf FPGA. It does **not** claim physical `2^-43 nm` optical laser resolution, quantum squeezing, or a photonic processor.
2. **Pure WavelengthScript boundary preserved:** All RTL (`Verilog` / `SystemVerilog`) lives strictly in a separate hardware verification workspace (`hardware/q51-fpga/`). Zero foreign-language runtimes or dependencies are added inside WavelengthScript (`shared/`, `WLS-CORE/1`, or the web/API app).
3. **Encoding ≠ cryptography:** Q51, Hamming(47,41), BCH(47,35,t=2), and Two-Mode Mixing are deterministic framing, channel-isolation, and error-resilience layers. Confidentiality, authenticity, and signatures remain 100% delegated to **X-Wing (`ML-KEM-768 + X25519`), `AES-256-GCM`, `ML-DSA-65`, and `SHA-256`**.
4. **Provisional BOM:** Component prices below are indicative market ranges (USD) for planning and review — not supplier quotes or an authorized purchase order.

---

## 2. Authoritative Software Reference Contracts

Every hardware register, polynomial, and fail-closed rule MUST match our verified TypeScript reference bit-for-bit:

| Hardware Core | Reference Module | Profile ID | Exact Bit Contract |
|---|---|---|---|
| **Core 1: Q51 Bijection Codec** | `shared/wls-spectral-gap.ts` | `WLS_SPECTRAL_GAP/1` | 7-bit CE bin (`0..127`) + 44-bit unsigned gap (`0..2^44-1`) ↔ exact 64-bit IEEE-754 `binary64` in `[380.0, 780.0) nm`, step `2^-43 nm` |
| **Core 2: Lane & Squeezing Codec** | `shared/wls-spectral-gap-v2.ts` | `WLS_Q51_SQUEEZING/1` | 4-bit active lane header (`bits 50..47`) + 47-bit interior codeword (`bits 46..0`) under `r ∈ {0, 1, 2}` |
| **Core 3: Two-Mode Boolean Mixer** | `shared/wls-spectral-resilience.ts` | `WLS_Q51_TWO_MODE_MIX/1` | Invertible `det = 1` over `GF(2)^51` Feistel pair `(a51, b51) ↔ (u51, v51)`, default rotation `19` (`gcd(19, 51) = 1`) |
| **Frozen Golden Vectors** | `docs/wls-spectral-gap-bijection-vectors.json` | Clean-room vectors | Raw 64-bit IEEE-754 hex ↔ `(bin, gap44)` pairs, verified with zero encoder imports |

---

## 3. RTL Architecture (Synthesizable Digital Cores)

Because every operation in Q51 and `WLS_Q51_SQUEEZING/1` is exact fixed-width integer or bit-level IEEE-754 logic, the entire pipeline synthesizes with **zero floating-point DSP blocks** and fits comfortably inside even a small 12k–20k LUT FPGA.

```text
Host PC (TypeScript Golden-Vector Runner)
   │  UART / USB-Serial (115,200 or 921,600 baud, CRC-8 framed)
   ▼
┌─────────────────────────────────────────────────────────────┐
│                   FPGA Top (`q51_fpga_top`)                 │
│                                                             │
│  ┌──────────────────┐   ┌───────────────────────────────┐  │
│  │ UART RX/TX +     │──▶│ Command Router & Cycle Timer  │  │
│  │ Frame Parser     │◀──│ (32-bit hardware tick count)  │  │
│  └──────────────────┘   └──────────────┬────────────────┘  │
│                                        │                    │
│       ┌────────────────────────────────┼────────────────┐   │
│       ▼                                ▼                ▼   │
│  ┌───────────────────┐  ┌──────────────────────┐  ┌──────┐ │
│  │ Core 1: Q51       │  │ Core 2: Squeezing    │  │Core 3│ │
│  │ IEEE-754 binary64 │  │ Engine (r = 0, 1, 2) │  │Q51×  │ │
│  │ Pack / Unpack     │  │ • r=0 Pass-through   │  │Q51   │ │
│  │ (Pure Bit Logic,  │  │ • r=1 Hamming(47,41) │  │Two-  │ │
│  │  Zero FP DSPs,    │  │ • r=2 BCH(47,35,t=2) │  │Mode  │ │
│  │  Fail-Closed)     │  │   + 4096×16b BRAM    │  │Mixer │ │
│  └───────────────────┘  └──────────────────────┘  └──────┘ │
└─────────────────────────────────────────────────────────────┘
```

### Core 1 — `q51_bijection_codec` (Zero-DSP IEEE-754 `binary64`)
- **Encode (`bin[6:0], gap[43:0] -> ieee64[63:0]`):**
  - `CE_TABLE[bin] = 380.0 + bin * 3.125` nm (`3.125 = 25 / 8`, exact in binary with 3 fractional bits).
  - Exact fixed-point sum in units of `2^-43 nm`: `scaled = (380 * 8 + 25 * bin) * 2^40 + gap[43:0]`.
  - Split at the `512.0 nm` IEEE-754 exponent boundary:
    - If `nm < 512.0` (`bin <= 42`, checked directly from MSB of `scaled`): biased exponent = `1023 + 8 = 1031` (`11'h407`), 52-bit mantissa = `(scaled << 1)` lower 52 bits (LSB of mantissa is `0` because step is `2^-43` while ULP below 512 is `2^-44`).
    - If `nm >= 512.0`: biased exponent = `1023 + 9 = 1032` (`11'h408`), 52-bit mantissa = `scaled` lower 52 bits (step `2^-43` equals 1 ULP).
  - Sign bit = `1'b0`. Latency: **1–2 clock cycles**.
- **Decode (`ieee64[63:0] -> bin[6:0], gap[43:0], err_flag`):**
  - **Fail-closed checks (assert `err_flag = 1`, output zeroed):**
    1. `sign != 0` (negative numbers, `-0.0`)
    2. `exp == 11'h7FF` (NaN / ±Infinity) or `exp == 11'h000` (subnormal / zero)
    3. `exp` not in `{11'h407, 11'h408}` (strictly outside `[256, 1024) nm`)
    4. Below `512.0 nm` (`exp == 11'h407`): if `mantissa[0] != 1'b0`, **fail closed** (off-grid `2^-44 nm` half-step!)
    5. Value `< 380.0 nm` or `>= 780.0 nm`
    6. Remainder `(nm - CE_TABLE[bin])` `>= 2.0 nm` (i.e. `gap >= 2^44`, landing in the dead guard band `[CE_TABLE[bin] + 2, CE_TABLE[bin] + 3.125)`)
  - Latency: **1–2 clock cycles**.

### Core 2 — `q51_squeezing_codec` (`r = 0, 1, 2`)
- **4-bit Active Lane Header (`lane[3:0]`):** Stored in `word51[50:47]`; interior codeword in `word51[46:0]`.
- **`r = 0` (Coherent):** 47-bit payload, 0 parity bits. Combinational pass-through.
- **`r = 1` (Standard — `Hamming(47, 41)` SEC):**
  - Parity bits placed at 1-based positions `1, 2, 4, 8, 16, 32` (`cw[0], cw[1], cw[3], cw[7], cw[15], cw[31]`), matching `hammingEncode41` / `hammingDecode47` verbatim.
  - Decode computes 6-bit syndrome `syn[5:0]`:
    - `syn == 0`: valid, 0 errors.
    - `1 <= syn <= 47`: flip `cw[syn - 1]`, report `corrected = 1`, `pos = syn`.
    - `syn > 47`: **fail closed** (`err_uncorrectable = 1`, output zeroed).
  - Estimated size: **~90 LUTs, 1 clock cycle**.
- **`r = 2` (Deep Squeezed — `BCH(47, 35, t = 2)` DEC):**
  - Systematic layout: `cw[46:12] = data35`, `cw[11:0] = (data35 * x^12) mod g(x)` with generator `g(x) = x^12 + x^10 + x^8 + x^5 + x^4 + x^3 + 1` (`13'h1539`).
  - Parallel 12-row XOR parity-check matrix `H` computes `syndrome[11:0]` in 1 cycle.
  - Syndrome lookup ROM: **4,096 × 16-bit (8 KiB)** initialized verbatim from `BCH47_SYNDROME_TABLE`:
    - `entry == 16'h0000`: 0 errors.
    - `entry[15:12] == 4'd1`: flip `cw[entry[5:0]]` (1-bit repair).
    - `entry[15:12] == 4'd2`: flip `cw[entry[5:0]]` and `cw[entry[11:6]]` (2-bit repair).
    - `entry == 16'hFFFF` (all 2,967 remaining syndromes): **fail closed** (`err_uncorrectable = 1`, output zeroed).
  - Estimated size: **~180 LUTs + 1 Block RAM (18 Kb / 36 Kb), 2 clock cycles**.

### Core 3 — `q51_two_mode_mixer` (`Q51 × Q51`)
- **Forward mix (`a51, b51, rot=19 -> u51, v51`):**
  - `u51 = a51 ^ b51`
  - `v51 = b51 ^ rotl51(u51, 19)`
- **Inverse unmix (`u51, v51, rot=19 -> a51, b51`):**
  - `b51 = v51 ^ rotl51(u51, 19)`
  - `a51 = u51 ^ b51`
- Estimated size: **~110 LUTs (fixed rotation `19` is pure wiring + two 51-bit XOR banks), 1 clock cycle**.

### Total Estimated FPGA Resource Footprint
| Resource | Estimated Usage | Typical 20k-LUT FPGA Capacity | Headroom |
|---|---|---|---|
| Logic LUTs (all 3 cores + UART harness) | ~900 – 1,400 LUTs | 12,000 – 20,736 LUTs | > 90% free |
| Flip-Flops | ~700 – 1,100 FFs | 12,000 – 20,736 FFs | > 90% free |
| Block RAM (BCH syndrome ROM) | 1 – 2 BRAMs (8 KiB) | 26 – 56 BRAMs | > 95% free |
| DSP Slices | **0 DSPs** | 28 – 90 DSPs | 100% free |
| Target Clock | 50 – 100 MHz | 100+ MHz | Comfortable single-cycle margin |

---

## 4. Provisional Costed Bill of Materials (BOM)

Choose **one** hardware tier after Tier A (zero-cost RTL simulation) passes 100%:

### Tier A — Zero-Spend Open-Source Simulation & Gate Synthesis (Required First Gate)
| Item | Tool / Source | License | Cost (USD) | Purpose |
|---|---|---|---|---|
| RTL Simulator | Icarus Verilog (`iverilog` / `vvp`) or Verilator | GPL / LGPL | $0 | Bit-exact simulation against frozen TS golden vectors |
| RTL Synthesizer | Yosys + `nextpnr-ecp5` | ISC | $0 | Real LUT/FF/BRAM counts and static timing (`Fmax`) |
| Vector Generator | `scripts/q51-export-hw-vectors.ts` (new) | AGPL-3.0 | $0 | Exports frozen hex vectors from `shared/wls-spectral-*.ts` |
| **Tier A Total** | | | **$0** | **Must pass 100% before ordering any hardware** |

### Tier B — Recommended Open-Source Physical FPGA Bench (Lattice ECP5 or Gowin)
| Qty | Component | Recommended Part / Class | Indicative Unit Price (USD) | Notes |
|---|---|---|---|---|
| 1 | FPGA Dev Board (Primary) | **Radiona ULX3S (ECP5-12F or 45F)** *or* **Sipeed Tang Nano 20K** | $35 – $115 | Tang Nano 20K (~$35–$45) is ultra-low-cost; ULX3S (~$95–$115) has gold-standard 100% open-source Yosys + `nextpnr-ecp5` support |
| 1 | Data Cable | Shielded USB-C data cable (1 m) | $8 – $12 | Programming + UART host vector streaming |
| 1 | Logic Analyzer (Optional) | 8-ch 24 MHz USB Logic Analyzer (Saleae-compatible / PulseView `sigrok`) | $12 – $18 | Captures physical pin waveforms (`err_flag`, `corrected`, `done` strobe) |
| 1 | Jumper / ESD Mat Kit | Female-to-female DuPont wires + basic ESD wrist strap | $10 – $15 | Safe bench probing |
| **Tier B Total** | | | **$65 – $160** | **Best cost-to-evidence ratio; 100% reproducible open-source bitstream** |

### Tier C — Optional Industry-Reference Cross-Check Bench (AMD/Xilinx Artix-7)
| Qty | Component | Recommended Part / Class | Indicative Unit Price (USD) | Notes |
|---|---|---|---|---|
| 1 | FPGA Dev Board (Secondary) | **Digilent Arty A7-35T** (XC7A35T, 33,280 logic cells, 50 BRAMs) | $159 – $179 | Free Vivado ML Standard Edition; industry-standard timing & power report |
| 1 | Micro-USB Cable + Probe Kit | Shielded Micro-USB data cable + logic analyzer | $20 – $30 | Host UART test harness + waveform capture |
| **Tier C Total** | | | **$180 – $210** | **Optional second-vendor verification for independent peer credibility** |

---

## 5. Measurable Acceptance Gates (Pass / Fail)

No milestone is claimed complete until its gate produces a committed, reproducible evidence log:

| Gate | Name | Exact Pass Criterion |
|---|---|---|
| **Gate 0** | Frozen Vector Export | Deterministic JSON/hex vector file exported from `shared/` covering: all 128 CE bins, `512.0 nm` ULP boundary, `r=0/1/2` pack/unpack, all 47 single-bit flips (`r=1`), 1-bit & 2-bit flips (`r=2`), uncorrectable 3-bit syndromes (`r=1,2`), NaN/Inf/negative/subnormal/off-grid `2^-44` half-step rejections, and `Q51 × Q51` mix/unmix round-trips. |
| **Gate 1** | Bit-Exact RTL Simulation | Self-checking Verilog testbench passes **100% of Gate 0 vectors** with **0 mismatches** in Icarus Verilog / Verilator. |
| **Gate 2** | Gate-Level Synthesis | Yosys synthesizes all 3 cores with **0 inferred latches**, **0 DSP slices**, and logs exact LUT, FF, BRAM, and `Fmax` numbers. |
| **Gate 3** | Physical Board Bring-Up | Bitstream flashed to physical FPGA; UART ping/version register responds cleanly over USB-serial. |
| **Gate 4** | On-Silicon Golden Vector Run | Host script streams 100% of Gate 0 vectors (plus 100,000+ pseudo-random seeded stress vectors) to the physical FPGA and verifies **0 bit mismatches** on readback. |
| **Gate 5** | Hardware Fault-Injection & Fail-Closed Proof | Physical FPGA corrects 100% of injected 1-bit (`r=1`) and 1-bit/2-bit (`r=2`) faults, and asserts `err_flag = 1` (zeroed output, zero silent channel drift) on 100% of invalid IEEE-754 / uncorrectable syndrome / wrong-lane inputs. |
| **Gate 6** | Public Evidence Disclosure | Publish synthesis report, UART readback transcript, cycle-count benchmark, board photo/waveform capture, and explicit digital-vs-photonic boundary note in `docs/q51-fpga-validation-report.md`. |

---

## 6. Recommended Execution Order

1. **Review & approve this spec** (confirm target board tier — Tier A simulation first, then Tier B ULX3S or Tang Nano 20K).
2. **Execute Gate 0 + Gate 1 + Gate 2** right here in software/RTL simulation (**$0 spend**) to lock down exact LUT/BRAM/timing numbers before ordering any board.
3. **Order the chosen Tier B board** (~$35–$115) only after Gate 1 & Gate 2 are green.
4. **Flash & run Gates 3–6** on the physical desk bench and publish the reproducible hardware validation report.
