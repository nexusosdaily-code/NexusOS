# Q51 & Variable Squeezing Profiles — Dedicated Digital Hardware (FPGA) Validation Core

Standalone, synthesizable **Verilog-2005 RTL** validating the WavelengthScript **Q51** 51-bit IEEE-754 `binary64` bijection, 4-bit active lane isolation, variable squeezing profiles (`r = 0, 1, 2`), fail-closed error rejection, and `Q51 × Q51` two-mode Boolean mixing for **Lattice ECP5** (target board: **Radiona ULX3S**).

> **Honest Scope Boundary:** This directory is strictly **digital silicon (FPGA) hardware validation**, not photonic laser hardware. It is completely isolated from WavelengthScript (`shared/`, `WLS-CORE/1`), which remains 100% pure WLS/TS with zero foreign-language dependencies. See [`docs/q51-fpga-validation-spec.md`](../../docs/q51-fpga-validation-spec.md).

## Verified Tier A & Pre-Silicon ULX3S Results (20 December 2026)

| Gate | Tool | Result |
|---|---|---|
| **Gate 0** — Frozen Vector & ROM Export | `npx tsx hardware/q51-fpga/scripts/export-vectors.ts` | **PASS** — 4,096 × 16-bit `BCH(47,35,t=2)` ROM + 950 frozen golden vectors exported from live TypeScript reference |
| **Gate 1** — Bit-Exact Core RTL Simulation | Icarus Verilog `12.0` (`tb_q51_fpga_core.v`) | **PASS — 960 / 960 passed, 0 failed** (670 valid Q51 bijection, 23 fail-closed invalid IEEE-754, 185 squeezing `r=0/1/2` + all 47 1-bit & 40 2-bit fault injections + 30 uncorrectable syndromes, 9 reserved lanes `6..14`, invalid `r=3`, 72 `Q51×Q51` two-mode mix/unmix) |
| **Gate 2** — Core Lattice ECP5 Synthesis | Yosys `0.51` (`synth_ecp5 -top q51_fpga_core`) | **PASS — 0 problems, 0 latches, 0 DSP slices** (`1,367 LUT4`, `220 TRELLIS_FF`, `4 DP16KD BRAM`) |
| **Gate 3 (Pre-Silicon)** — ULX3S UART Wrapper Simulation & Full Synthesis | Icarus Verilog `12.0` (`tb_q51_ulx3s_uart.v`) + Yosys `0.51` (`synth_ulx3s.ys`) | **PASS — 5 / 5 serial 8N1 frame checks passed** (PING, BCH `r=2` encode, 2-bit mantissa fault repair, fail-closed NaN rejection, two-mode mix); full ULX3S top (`q51_ulx3s_top`) = **1,660 LUT4, 684 TRELLIS_FF, 4 DP16KD BRAM, 0 DSPs** |

### Full Board Headroom on Radiona ULX3S (`q51_ulx3s_top` with UART + LEDs)
- **ULX3S-12F** (12k LUT4, 32 DP16KD BRAM, 28 DSP): uses **~13.8% LUTs**, **12.5% BRAM**, **0% DSP**
- **ULX3S-45F** (44k LUT4, 108 DP16KD BRAM, 72 DSP): uses **~3.8% LUTs**, **3.7% BRAM**, **0% DSP**

## Reproduce All Simulation & Synthesis Checks (~6 Seconds)

```bash
# Gate 0: Export frozen BCH syndrome ROM & golden vectors from live TypeScript reference
npx tsx hardware/q51-fpga/scripts/export-vectors.ts

# Gate 1: Core bit-exact RTL simulation (960 checks)
iverilog -g2005 -Wall -o /tmp/tb_q51_fpga_core \
  hardware/q51-fpga/rtl/q51_bijection_codec.v \
  hardware/q51-fpga/rtl/q51_hamming47.v \
  hardware/q51-fpga/rtl/q51_bch47.v \
  hardware/q51-fpga/rtl/q51_two_mode_mixer.v \
  hardware/q51-fpga/rtl/q51_fpga_core.v \
  hardware/q51-fpga/tb/tb_q51_fpga_core.v && vvp /tmp/tb_q51_fpga_core

# Gate 2: Core Lattice ECP5 synthesis
yosys hardware/q51-fpga/synth_ecp5.ys

# Gate 3 (Pre-Silicon): Full ULX3S 8N1 UART serial simulation + full board synthesis
iverilog -g2005 -Wall -o /tmp/tb_q51_ulx3s_uart \
  hardware/q51-fpga/rtl/q51_bijection_codec.v \
  hardware/q51-fpga/rtl/q51_hamming47.v \
  hardware/q51-fpga/rtl/q51_bch47.v \
  hardware/q51-fpga/rtl/q51_two_mode_mixer.v \
  hardware/q51-fpga/rtl/q51_fpga_core.v \
  hardware/q51-fpga/rtl/q51_uart_rx.v \
  hardware/q51-fpga/rtl/q51_uart_tx.v \
  hardware/q51-fpga/rtl/q51_ulx3s_top.v \
  hardware/q51-fpga/tb/tb_q51_ulx3s_uart.v && vvp /tmp/tb_q51_ulx3s_uart

yosys hardware/q51-fpga/synth_ulx3s.ys
```

## Physical Board Flash Flow (Radiona ULX3S-12F / 45F — Gate 3 Hardware Bring-Up)

```bash
# Place & route + pack + flash over USB-C (adjust --12k or --45k for your ULX3S model)
nextpnr-ecp5 --12k --package CABGA381 \
  --json /tmp/q51_ulx3s_top.json \
  --lpf hardware/q51-fpga/constraints/ulx3s_v20.lpf \
  --textcfg /tmp/q51_ulx3s_top.config
ecppack /tmp/q51_ulx3s_top.config /tmp/q51_ulx3s_top.bit
openFPGALoader -b ulx3s /tmp/q51_ulx3s_top.bit
```
