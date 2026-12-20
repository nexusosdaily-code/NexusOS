// SPDX-License-Identifier: AGPL-3.0-or-later
// Gate 0: Export bit-exact hardware ROM and frozen test vectors from live TypeScript reference.
import fs from "node:fs";
import path from "node:path";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  packSpectralGap,
  unpackSpectralGap,
} from "../../../shared/wls-spectral-gap";
import {
  bchDecode47,
  bchEncode35,
  hammingDecode47,
  hammingEncode41,
  packSqueezedHubWavelength,
  unpackSqueezedHubWavelength,
  type HubActiveLaneId,
  type Q51SqueezingLevel,
} from "../../../shared/wls-spectral-gap-v2";
import {
  TWO_MODE_DEFAULT_ROTATION_51,
  mixTwoModeQ51Word,
  unmixTwoModeQ51Word,
} from "../../../shared/wls-spectral-resilience";
import { CE_TABLE } from "../../../shared/wnsp-model";

const ROOT = path.resolve(import.meta.dirname, "..");
const ROM_DIR = path.join(ROOT, "rom");
const VEC_DIR = path.join(ROOT, "vectors");
fs.mkdirSync(ROM_DIR, { recursive: true });
fs.mkdirSync(VEC_DIR, { recursive: true });

function f64ToHex64(nm: number): string {
  const buf = new ArrayBuffer(8);
  const dv = new DataView(buf);
  dv.setFloat64(0, nm, false); // big-endian
  return dv.getBigUint64(0, false).toString(16).padStart(16, "0");
}

function hex64ToF64(hex: string): number {
  const buf = new ArrayBuffer(8);
  const dv = new DataView(buf);
  dv.setBigUint64(0, BigInt("0x" + hex), false);
  return dv.getFloat64(0, false);
}

// Deterministic xorshift64* PRNG for reproducible stress vectors
let prngState = 0x51a7_c0de_2026_1220n;
function nextU64(): bigint {
  let x = prngState;
  x ^= (x >> 12n);
  x ^= (x << 25n) & 0xffff_ffff_ffff_ffffn;
  x ^= (x >> 27n);
  prngState = x;
  return (x * 0x2545_f491_4f6c_dd1dn) & 0xffff_ffff_ffff_ffffn;
}

// 1. Export exact 4,096 x 16-bit BCH(47,35,t=2) syndrome ROM (g(x) = 0x1539)
{
  const BCH47_GENERATOR = 0x1539;
  const CODEWORD_BITS = 47;
  const bitSyndrome = new Uint16Array(CODEWORD_BITS);
  let rem = 1;
  for (let bit = 0; bit < CODEWORD_BITS; bit++) {
    bitSyndrome[bit] = rem;
    rem <<= 1;
    if ((rem & 0x1000) !== 0) rem ^= BCH47_GENERATOR;
  }
  const rom = new Uint16Array(4096).fill(0xffff);
  rom[0] = 0;
  for (let i = 0; i < CODEWORD_BITS; i++) {
    rom[bitSyndrome[i]] = (1 << 12) | i;
  }
  for (let i = 0; i < CODEWORD_BITS; i++) {
    for (let j = i + 1; j < CODEWORD_BITS; j++) {
      rom[bitSyndrome[i] ^ bitSyndrome[j]] = (2 << 12) | (j << 6) | i;
    }
  }
  const lines: string[] = [];
  for (let s = 0; s < 4096; s++) {
    lines.push(rom[s].toString(16).padStart(4, "0"));
  }
  fs.writeFileSync(path.join(ROM_DIR, "bch47_syndrome_rom.hex"), lines.join("\n") + "\n");
  console.log(`Wrote BCH(47,35,t=2) syndrome ROM: 4096 x 16-bit entries`);
}

// 2. Export Q51 valid bijection vectors: <bin_2hex>_<gap44_11hex>_<ieee64_16hex>
// Packed as 128-bit hex line: [127:120]=bin, [119:76]=gap44, [75:64]=0, [63:0]=ieee64
// Simpler: space-separated hex tokens for $fscanf in Verilog!
{
  const validLines: string[] = [];
  const addValid = (bin: number, gap: bigint) => {
    const nm = packSpectralGap(bin, gap);
    const u = unpackSpectralGap(nm);
    if (u.bin !== bin || u.gapValue !== gap) {
      throw new Error(`TS reference self-check failed for bin=${bin} gap=${gap}`);
    }
    validLines.push(
      `${bin.toString(16).padStart(2, "0")} ${gap.toString(16).padStart(11, "0")} ${f64ToHex64(nm)}`,
    );
  };

  // All 128 CE bins at gap=0, gap=1, gap=max
  for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
    addValid(bin, 0n);
    addValid(bin, 1n);
    addValid(bin, SPECTRAL_GAP_MAX_GAP_VALUE);
  }
  // Intensive 512.0 nm ULP boundary bins (41, 42, 43)
  for (const bin of [41, 42, 43]) {
    for (const gap of [
      0n,
      1n,
      2n,
      0x5555_5555_555n,
      0xaaaa_aaaa_aaan,
      (1n << 43n) - 1n,
      1n << 43n,
      (1n << 43n) + 1n,
      SPECTRAL_GAP_MAX_GAP_VALUE - 1n,
      SPECTRAL_GAP_MAX_GAP_VALUE,
    ]) {
      addValid(bin, gap);
    }
  }
  // 256 deterministic pseudo-random vectors across all 128 bins
  for (let i = 0; i < 256; i++) {
    const r = nextU64();
    const bin = Number(r & 0x7fn);
    const gap = (r >> 7n) & SPECTRAL_GAP_MAX_GAP_VALUE;
    addValid(bin, gap);
  }
  fs.writeFileSync(path.join(VEC_DIR, "q51_bijection_valid.txt"), validLines.join("\n") + "\n");
  console.log(`Wrote Q51 valid bijection vectors: ${validLines.length}`);
}

// 3. Export Q51 fail-closed invalid IEEE-754 vectors (every single one MUST throw in TS and assert err_flag=1 in RTL)
{
  const invalidHexes: string[] = [
    "0000000000000000", // +0.0
    "8000000000000000", // -0.0
    "c079000000000000", // -400.0 (negative)
    "7ff0000000000000", // +Inf
    "fff0000000000000", // -Inf
    "7ff8000000000000", // qNaN
    "7ff0000000000001", // sNaN
    "0000000000000001", // subnormal
    f64ToHex64(379.99999999999994), // just below 380.0
    f64ToHex64(780.0), // exact upper exclusive bound
    f64ToHex64(780.0 + 2 ** -43), // above 780.0
    f64ToHex64(1024.0), // exp=1033
    f64ToHex64(255.999), // exp=1030
    // Off-grid 2^-44 nm half-steps below 512.0 nm (mantissa LSB = 1!)
    f64ToHex64(380.0 + 2 ** -44),
    f64ToHex64(508.125 + 2 ** -44),
    f64ToHex64(511.99999999999994),
    // Guard-band values [CE_TABLE[bin] + 2.0, CE_TABLE[bin] + 3.125)
    f64ToHex64(CE_TABLE[0] + 2.0),
    f64ToHex64(CE_TABLE[0] + 2.5),
    f64ToHex64(CE_TABLE[41] + 2.0),
    f64ToHex64(CE_TABLE[42] + 2.0),
    f64ToHex64(CE_TABLE[42] + 3.0),
    f64ToHex64(CE_TABLE[127] + 2.0),
    f64ToHex64(CE_TABLE[127] + 3.0),
  ];

  for (const hex of invalidHexes) {
    let rejected = false;
    try {
      unpackSpectralGap(hex64ToF64(hex));
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error(`Invalid vector ${hex} was NOT rejected by TS unpackSpectralGap!`);
    }
  }
  fs.writeFileSync(path.join(VEC_DIR, "q51_bijection_invalid.txt"), invalidHexes.join("\n") + "\n");
  console.log(`Wrote Q51 fail-closed invalid vectors: ${invalidHexes.length}`);
}

// 4. Export Squeezing vectors (r=0, 1, 2): encode, clean decode, fault-injected decode, and fail-closed uncorrectable decode
// Format: <r_1hex> <lane_1hex> <payload_12hex> <expected_ieee64_16hex> <rx_cw47_12hex> <expect_err_1hex> <expect_corr_count_1hex>
{
  const sqLines: string[] = [];

  const pushSqueeze = (
    r: Q51SqueezingLevel,
    lane: HubActiveLaneId,
    payload: bigint,
    flipBits: number[], // 0-based bit indices in 47-bit codeword to flip
    expectErr: boolean,
  ) => {
    const nm = packSqueezedHubWavelength(lane, payload, r);
    const ieeeHex = f64ToHex64(nm);
    const { bin, gapValue } = unpackSpectralGap(nm);
    const word51 = (BigInt(bin) << 44n) | gapValue;
    let cw47 = word51 & ((1n << 47n) - 1n);
    for (const b of flipBits) cw47 ^= 1n << BigInt(b);

    // Cross-check against TS decoder
    const rxWord51 = (BigInt(lane) << 47n) | cw47;
    const rxNm = packSpectralGap(Number(rxWord51 >> 44n), rxWord51 & SPECTRAL_GAP_MAX_GAP_VALUE);
    if (expectErr) {
      let threw = false;
      try {
        unpackSqueezedHubWavelength(rxNm, r);
      } catch {
        threw = true;
      }
      if (!threw) {
        throw new Error(`Expected TS unpackSqueezedHubWavelength to fail closed for r=${r} flips=${flipBits}`);
      }
      sqLines.push(
        `${r} ${lane.toString(16)} ${payload.toString(16).padStart(12, "0")} ${ieeeHex} ${cw47.toString(16).padStart(12, "0")} 1 0`,
      );
    } else {
      const dec = unpackSqueezedHubWavelength(rxNm, r);
      if (dec.payload !== payload || dec.laneId !== lane) {
        throw new Error(`TS squeezing decode mismatch for r=${r} flips=${flipBits}`);
      }
      sqLines.push(
        `${r} ${lane.toString(16)} ${payload.toString(16).padStart(12, "0")} ${ieeeHex} ${cw47.toString(16).padStart(12, "0")} 0 ${dec.correctedBitPositions.length}`,
      );
    }
  };

  const ACTIVE_LANES: readonly HubActiveLaneId[] = [0, 1, 2, 3, 4, 5, 15];

  // r=0 Coherent (47-bit pass-through)
  for (let i = 0; i < 16; i++) {
    const lane = ACTIVE_LANES[i % ACTIVE_LANES.length];
    const payload = i === 0 ? 0n : i === 1 ? ((1n << 47n) - 1n) : (nextU64() & ((1n << 47n) - 1n));
    pushSqueeze(0, lane, payload, [], false);
  }

  // r=1 Standard Hamming(47,41): clean + EVERY SINGLE 1-bit flip (positions 0..46) + uncorrectable multi-bit errors
  const sample41 = 0x15a_7c0d_e202n & ((1n << 41n) - 1n);
  pushSqueeze(1, 3, 0n, [], false);
  pushSqueeze(1, 15, (1n << 41n) - 1n, [], false);
  pushSqueeze(1, 5, sample41, [], false);
  for (let bit = 0; bit < 47; bit++) {
    pushSqueeze(1, ACTIVE_LANES[bit % ACTIVE_LANES.length], sample41, [bit], false);
  }
  // Find 10 distinct 2-bit flips whose Hamming syndrome > 47 (fail-closed!)
  let hammingUncorrCount = 0;
  for (let i = 0; i < 47 && hammingUncorrCount < 10; i++) {
    for (let j = i + 1; j < 47 && hammingUncorrCount < 10; j++) {
      const syn = (i + 1) ^ (j + 1);
      if (syn > 47) {
        pushSqueeze(1, 4, sample41, [i, j], true);
        hammingUncorrCount++;
      }
    }
  }

  // r=2 Deep Squeezed BCH(47,35,t=2): clean + 1-bit flips + 2-bit flips + uncorrectable 3-bit flips
  const sample35 = 0x5_a7c0_de20n & ((1n << 35n) - 1n);
  pushSqueeze(2, 0, 0n, [], false);
  pushSqueeze(2, 15, (1n << 35n) - 1n, [], false);
  pushSqueeze(2, 2, sample35, [], false);
  // All 47 single-bit flips
  for (let bit = 0; bit < 47; bit++) {
    pushSqueeze(2, ACTIVE_LANES[bit % ACTIVE_LANES.length], sample35, [bit], false);
  }
  // 40 diverse 2-bit flips (data+data, data+parity, parity+parity, boundary bits)
  for (let k = 0; k < 40; k++) {
    const b0 = k % 46;
    const b1 = (k * 7 + 13) % 47;
    if (b0 !== b1) {
      pushSqueeze(2, ACTIVE_LANES[k % ACTIVE_LANES.length], sample35, [b0, b1], false);
    }
  }
  // 20 uncorrectable 3-bit flips (verified to throw in TS bchDecode47)
  let bchUncorrCount = 0;
  const baseBchCw = bchEncode35(sample35);
  for (let k = 0; k < 200 && bchUncorrCount < 20; k++) {
    const b0 = (k * 3) % 47;
    const b1 = (k * 11 + 5) % 47;
    const b2 = (k * 19 + 17) % 47;
    if (b0 === b1 || b1 === b2 || b0 === b2) continue;
    const corrupted = baseBchCw ^ (1n << BigInt(b0)) ^ (1n << BigInt(b1)) ^ (1n << BigInt(b2));
    try {
      bchDecode47(corrupted);
    } catch {
      pushSqueeze(2, 5, sample35, [b0, b1, b2], true);
      bchUncorrCount++;
    }
  }

  fs.writeFileSync(path.join(VEC_DIR, "q51_squeezing_vectors.txt"), sqLines.join("\n") + "\n");
  console.log(`Wrote Q51 squeezing vectors (r=0,1,2 + fault injection + fail-closed): ${sqLines.length}`);
}

// 5. Export Q51 x Q51 Two-Mode Boolean Mixing vectors (rot = 19)
// Format: <a51_13hex> <b51_13hex> <u51_13hex> <v51_13hex>
{
  const tmLines: string[] = [];
  const mask51 = (1n << 51n) - 1n;
  const pairs: Array<[bigint, bigint]> = [
    [0n, 0n],
    [mask51, mask51],
    [mask51, 0n],
    [0n, mask51],
    [1n, 0n],
    [0n, 1n],
    [1n << 50n, 1n << 50n],
    [0x5555555555555n & mask51, 0x2aaaaaaaaaaaan & mask51],
  ];
  for (let i = 0; i < 64; i++) {
    pairs.push([nextU64() & mask51, nextU64() & mask51]);
  }
  for (const [a, b] of pairs) {
    const { u51, v51 } = mixTwoModeQ51Word(a, b, TWO_MODE_DEFAULT_ROTATION_51);
    const back = unmixTwoModeQ51Word(u51, v51, TWO_MODE_DEFAULT_ROTATION_51);
    if (back.a51 !== a || back.b51 !== b) {
      throw new Error("TS two-mode round-trip mismatch");
    }
    tmLines.push(
      `${a.toString(16).padStart(13, "0")} ${b.toString(16).padStart(13, "0")} ${u51.toString(16).padStart(13, "0")} ${v51.toString(16).padStart(13, "0")}`,
    );
  }
  fs.writeFileSync(path.join(VEC_DIR, "q51_two_mode_vectors.txt"), tmLines.join("\n") + "\n");
  console.log(`Wrote Q51xQ51 two-mode mixing vectors: ${tmLines.length}`);
}

console.log("Gate 0 complete: all ROM and frozen golden vectors exported.");
