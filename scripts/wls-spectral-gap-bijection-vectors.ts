// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Deterministic Golden Test Vectors for `WLS_SPECTRAL_GAP/1` and
 * `WLS_SPECTRAL_GAP_TUPLES/1` Bijection Proof.
 *
 * Specification: docs/wls-spectral-gap-tuples-spec.md
 * Committed vectors: docs/wls-spectral-gap-bijection-vectors.json
 *
 * Usage:
 *   node_modules/.bin/node node_modules/tsx/dist/cli.mjs scripts/wls-spectral-gap-bijection-vectors.ts --check
 *   node_modules/.bin/node node_modules/tsx/dist/cli.mjs scripts/wls-spectral-gap-bijection-vectors.ts --write
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CE_STEP_NM, N_DIR, NM_MAX, NM_MIN, OAM_MODES, POLARISATIONS } from "../shared/wnsp-model";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_BITS,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  SPECTRAL_GAP_PROFILE,
  SPECTRAL_GAP_SUB_STEP_NM,
  SPECTRAL_GAP_TOTAL_BITS,
  SPECTRAL_GAP_TOTAL_STATES,
  packSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
} from "../shared/wls-spectral-gap";
import {
  HILBERT_AUX_BITS,
  HILBERT_AUX_MAX_BYTE,
  HILBERT_AUX_VALID_STATES,
  HILBERT_TUPLE_BYTES,
  HILBERT_TUPLE_STRIDE,
  HILBERT_TUPLE_TOTAL_BITS,
  HILBERT_TUPLE_TOTAL_STATES,
  SPECTRAL_GAP_TUPLE_PROFILE,
  computeHilbertTupleFrameAnchor,
  createHilbertTupleFrame,
  float64ToIeee754Hex,
  packHilbertTupleBytes,
  packHilbertTupleFromBin,
  packHilbertTupleFrameToBuffer,
} from "../shared/wls-spectral-gap-tuples";
import { verifyGoldenBijectionVectors } from "../shared/wls-spectral-gap-clean-verifier";
import type { WlsPolarisation, WlsPropagationDir } from "../shared/wls-spectral-gap-tuples";

export const SPECTRAL_GAP_BIJECTION_VECTORS_PATH = fileURLToPath(
  new URL("../docs/wls-spectral-gap-bijection-vectors.json", import.meta.url),
);
export const SPECTRAL_GAP_BIJECTION_VECTORS_FORMAT = "WLS_SPECTRAL_GAP_BIJECTION-KAT/1" as const;

/** Exact gapValue inside Bin 42 (base 511.25 nm) where λ = 512.0 nm exactly: 0.75 * 2^43 = 3 * 2^41. */
export const BIN42_512NM_GAP_VALUE = 3n << 41n; // 0x60000000000n = 6,597,069,766,656n

const bytesToHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function wavelengthVector(label: string, bin: number, gapValue: bigint) {
  const lambdaNm = packSpectralGap(bin, gapValue);
  const unpacked = unpackSpectralGap(lambdaNm);
  if (unpacked.bin !== bin || unpacked.gapValue !== gapValue) {
    throw new Error(`Encoder round-trip failed for ${label}`);
  }
  const wavelength51 = unpackWavelengthTo51Bits(lambdaNm);
  return {
    label,
    bin,
    gapValueDec: gapValue.toString(10),
    gapValueHex: gapValue.toString(16).padStart(11, "0"),
    wavelength51Hex: wavelength51.toString(16).padStart(13, "0"),
    lambdaNm,
    ieee754Hex: float64ToIeee754Hex(lambdaNm),
    exponent: lambdaNm < 512 ? 8 : 9,
  };
}

function tupleVector(
  label: string,
  bin: number,
  gapValue: bigint,
  oam: number,
  pol: WlsPolarisation,
  dir: WlsPropagationDir,
) {
  const tuple = packHilbertTupleFromBin({ bin, gapValue, oam, pol, dir });
  const bytes = packHilbertTupleBytes({
    lambdaNm: tuple.lambdaNm,
    oam: tuple.oam,
    pol: tuple.pol,
    dir: tuple.dir,
  });
  return {
    label,
    bin: tuple.bin,
    gapValueDec: tuple.gapValue.toString(10),
    lambdaNm: tuple.lambdaNm,
    ieee754Hex: float64ToIeee754Hex(tuple.lambdaNm),
    oam: tuple.oam,
    pol: tuple.pol,
    dir: tuple.dir,
    auxByte: tuple.auxByte,
    packed59Hex: tuple.packed59.toString(16).padStart(15, "0"),
    tupleBytesHex: bytesToHex(bytes),
    float64Tuple: [tuple.lambdaNm, tuple.oam, tuple.polBit, tuple.dirBit],
  };
}

/** Deterministic SHA-256 stream for reproducible property-sampled golden tuples. */
function seededBytes(label: string, index: number): Uint8Array {
  return new Uint8Array(
    createHash("sha256").update(`WLS-SPECTRAL-GAP-BIJECTION-KAT-V1:${label}:${index}`).digest(),
  );
}

export function generateSpectralGapBijectionVectors(): Record<string, unknown> {
  // 1. Exhaustive 128-bin boundary vectors: every bin 0..127 at min (0) and max (2^44 - 1)
  const binBoundaryVectors: ReturnType<typeof wavelengthVector>[] = [];
  for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
    binBoundaryVectors.push(wavelengthVector(`bin-${bin}-min`, bin, 0n));
    binBoundaryVectors.push(wavelengthVector(`bin-${bin}-max`, bin, SPECTRAL_GAP_MAX_GAP_VALUE));
  }

  // 2. 512 nm IEEE-754 exponent / ULP boundary transition in Bin 42 (base 511.25 nm)
  const ulp512Offsets = [-4n, -2n, -1n, 0n, 1n, 2n, 4n];
  const ulp512TransitionVectors = ulp512Offsets.map((delta) =>
    wavelengthVector(
      `bin-42-512nm${delta < 0n ? delta.toString() : `+${delta.toString()}`}`,
      42,
      BIN42_512NM_GAP_VALUE + delta,
    ),
  );

  // 3. Canonical multi-coordinate Hilbert tuple boundary & deterministic property vectors
  const tupleVectors: ReturnType<typeof tupleVector>[] = [
    tupleVector("min-state", 0, 0n, 0, "H", "+k"),
    tupleVector("bin-0-gap-1-v-rev", 0, 1n, 1, "V", "-k"),
    tupleVector("bin-42-just-below-512nm", 42, BIN42_512NM_GAP_VALUE - 1n, 24, "H", "-k"),
    tupleVector("bin-42-exact-512nm", 42, BIN42_512NM_GAP_VALUE, 25, "V", "+k"),
    tupleVector("bin-42-just-above-512nm", 42, BIN42_512NM_GAP_VALUE + 1n, 48, "H", "+k"),
    tupleVector("max-state", 127, SPECTRAL_GAP_MAX_GAP_VALUE, 49, "V", "-k"),
  ];

  // 32 deterministic property-sampled tuples covering the full 59-bit space
  for (let i = 0; i < 32; i++) {
    const h = seededBytes("tuple-sample", i);
    const bin = h[0] & 0x7f;
    let gap = 0n;
    for (let j = 1; j <= 6; j++) {
      gap = (gap << 8n) | BigInt(h[j]);
    }
    gap &= SPECTRAL_GAP_MAX_GAP_VALUE;
    const oam = h[7] % OAM_MODES;
    const pol: WlsPolarisation = (h[8] & 1) === 0 ? "H" : "V";
    const dir: WlsPropagationDir = (h[9] & 1) === 0 ? "+k" : "-k";
    tupleVectors.push(tupleVector(`sampled-${i}`, bin, gap, oam, pol, dir));
  }

  // 4. Multi-tuple typed Float64Array frame + WLSHT001 binary buffer golden vector
  const frameInputs = [
    { lambdaNm: packSpectralGap(0, 0n), oam: 0, pol: "H" as const, dir: "+k" as const },
    {
      lambdaNm: packSpectralGap(42, BIN42_512NM_GAP_VALUE - 1n),
      oam: 17,
      pol: "V" as const,
      dir: "+k" as const,
    },
    {
      lambdaNm: packSpectralGap(42, BIN42_512NM_GAP_VALUE),
      oam: 18,
      pol: "H" as const,
      dir: "-k" as const,
    },
    {
      lambdaNm: packSpectralGap(127, SPECTRAL_GAP_MAX_GAP_VALUE),
      oam: 49,
      pol: "V" as const,
      dir: "-k" as const,
    },
  ];
  const frame = createHilbertTupleFrame(frameInputs);
  const frameBuffer = packHilbertTupleFrameToBuffer(frame);
  const frameAnchor = computeHilbertTupleFrameAnchor(frame);

  const frameVector = {
    description: "4-tuple WLSHT001 binary buffer spanning bin 0, the 512 nm transition in bin 42, and bin 127 max.",
    tupleCount: frame.length,
    stride: HILBERT_TUPLE_STRIDE,
    bufferByteLength: frameBuffer.byteLength,
    bufferHex: bytesToHex(new Uint8Array(frameBuffer)),
    anchorSha256: frameAnchor,
    tuples: frameInputs.map((inp, idx) => {
      const u = unpackSpectralGap(inp.lambdaNm);
      return tupleVector(`frame-${idx}`, u.bin, u.gapValue, inp.oam, inp.pol, inp.dir);
    }),
  };

  // 5. Negative / fail-closed rejection vectors
  const badMagicBuf = new Uint8Array(frameBuffer.slice(0));
  badMagicBuf[0] ^= 0xff;

  const badReservedBuf = new Uint8Array(frameBuffer.slice(0));
  badReservedBuf[12] = 1;

  const badOamTupleBytes = packHilbertTupleBytes(frameInputs[0]);
  badOamTupleBytes[8] = 200; // OAM 50 (reserved)

  const offGridTupleBytes = new Uint8Array(HILBERT_TUPLE_BYTES);
  new DataView(offGridTupleBytes.buffer).setFloat64(0, 380 + 2 ** -44, true);
  offGridTupleBytes[8] = 0;

  const negativeVectors = [
    {
      label: "half-ulp-violet-380+2^-44",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(380 + 2 ** -44),
      reason: "Half-ULP perturbation (2^-44 nm) below 512 nm is off the uniform 2^-43 nm grid.",
    },
    {
      label: "half-ulp-below-512nm",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(512 - 2 ** -44),
      reason: "Half-ULP perturbation immediately below the 512 nm exponent boundary.",
    },
    {
      label: "bin-offset-exact-2nm",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(380 + 2.0),
      reason: "Offset 2.0 nm inside bin 0 equals 2^44 * 2^-43, outside [0, 2^44 - 1].",
    },
    {
      label: "bin-42-offset-2.5nm",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(511.25 + 2.5),
      reason: "Offset 2.5 nm inside bin 42 falls in the unused [2.0, 3.125) nm guard band.",
    },
    {
      label: "below-min-380nm",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(380 - 2 ** -44),
      reason: "Wavelength strictly below 380.0 nm.",
    },
    {
      label: "at-upper-bound-780nm",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(780.0),
      reason: "Upper bound 780.0 nm is excluded ([380, 780) half-open).",
    },
    {
      label: "negative-wavelength",
      kind: "ieee754Hex",
      value: float64ToIeee754Hex(-380.0),
      reason: "Negative wavelength rejected.",
    },
    {
      label: "positive-infinity",
      kind: "ieee754Hex",
      value: "7ff0000000000000",
      reason: "Non-finite +Infinity rejected.",
    },
    {
      label: "quiet-nan",
      kind: "ieee754Hex",
      value: "7ff8000000000000",
      reason: "Non-finite NaN rejected.",
    },
    {
      label: "reserved-aux-byte-200-oam-50",
      kind: "auxByte",
      value: 200,
      reason: "auxByte 200 decodes to OAM 50 (valid OAM is 0..49).",
    },
    {
      label: "reserved-aux-byte-255-oam-63",
      kind: "auxByte",
      value: 255,
      reason: "auxByte 255 decodes to OAM 63 (reserved).",
    },
    {
      label: "packed59-reserved-oam-50",
      kind: "packed59Hex",
      value: "0000000000000c8",
      reason: "59-bit packed integer with auxByte 0xc8 (OAM 50) rejected.",
    },
    {
      label: "packed59-bit-59-set",
      kind: "packed59Hex",
      value: (1n << 59n).toString(16).padStart(16, "0"),
      reason: "Non-zero bit 59 above the 59-bit tuple range rejected.",
    },
    {
      label: "tuple-bytes-reserved-oam",
      kind: "tupleBytesHex",
      value: bytesToHex(badOamTupleBytes),
      reason: "9-byte tuple with reserved auxByte 200 rejected.",
    },
    {
      label: "tuple-bytes-off-grid-wavelength",
      kind: "tupleBytesHex",
      value: bytesToHex(offGridTupleBytes),
      reason: "9-byte tuple with half-ULP off-grid wavelength rejected.",
    },
    {
      label: "frame-buffer-bad-magic",
      kind: "frameBufferHex",
      value: bytesToHex(badMagicBuf),
      reason: "WLSHT001 buffer with corrupted magic header rejected.",
    },
    {
      label: "frame-buffer-nonzero-reserved",
      kind: "frameBufferHex",
      value: bytesToHex(badReservedBuf),
      reason: "WLSHT001 buffer with non-zero reserved flags rejected.",
    },
  ];

  const doc = {
    format: SPECTRAL_GAP_BIJECTION_VECTORS_FORMAT,
    profiles: [SPECTRAL_GAP_PROFILE, SPECTRAL_GAP_TUPLE_PROFILE],
    specification: "docs/wls-spectral-gap-tuples-spec.md",
    notice:
      "Deterministic known-answer bijection vectors for WLS_SPECTRAL_GAP/1 and WLS_SPECTRAL_GAP_TUPLES/1. Independently verified by shared/wls-spectral-gap-clean-verifier.ts (zero shared imports). Software encoding only; never a cryptographic primitive.",
    constants: {
      nmMin: NM_MIN,
      nmMax: NM_MAX,
      ceBins: SPECTRAL_GAP_BINS,
      ceStepNm: CE_STEP_NM,
      gapBits: SPECTRAL_GAP_BITS,
      wavelengthTotalBits: SPECTRAL_GAP_TOTAL_BITS,
      subStepNm: SPECTRAL_GAP_SUB_STEP_NM,
      subStepExponent: -43,
      bin42_512nmGapValueDec: BIN42_512NM_GAP_VALUE.toString(10),
      bin42_512nmGapValueHex: BIN42_512NM_GAP_VALUE.toString(16),
      oamModes: OAM_MODES,
      polarisations: POLARISATIONS,
      directions: N_DIR,
      auxBits: HILBERT_AUX_BITS,
      auxValidStates: HILBERT_AUX_VALID_STATES,
      auxMaxByte: HILBERT_AUX_MAX_BYTE,
      tupleTotalBits: HILBERT_TUPLE_TOTAL_BITS,
      tupleBytes: HILBERT_TUPLE_BYTES,
      tupleFloat64Stride: HILBERT_TUPLE_STRIDE,
      totalWavelengthStatesDec: SPECTRAL_GAP_TOTAL_STATES.toString(10),
      totalTupleStatesDec: HILBERT_TUPLE_TOTAL_STATES.toString(10),
    },
    binBoundaryVectors,
    ulp512TransitionVectors,
    tupleVectors,
    frameVector,
    negativeVectors,
  };

  // Cross-check the entire generated document with the zero-import clean-room verifier.
  const report = verifyGoldenBijectionVectors(doc);
  if (!report.passed) {
    throw new Error("Clean-room verifier rejected generated bijection vectors.");
  }

  return doc;
}

export function serializeSpectralGapBijectionVectors(vectors: unknown): string {
  return `${JSON.stringify(vectors, null, 2)}\n`;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const mode = process.argv[2];
  if (mode !== "--write" && mode !== "--check") {
    console.error("Usage: wls-spectral-gap-bijection-vectors.ts --write|--check");
    process.exit(2);
  }
  const text = serializeSpectralGapBijectionVectors(generateSpectralGapBijectionVectors());
  if (mode === "--write") {
    writeFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, text);
    const digest = createHash("sha256").update(text).digest("hex");
    console.log(`Wrote ${SPECTRAL_GAP_BIJECTION_VECTORS_PATH} (SHA-256 ${digest})`);
  } else if (readFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, "utf8") !== text) {
    console.error("Committed spectral-gap bijection vectors differ from the live implementation.");
    process.exit(1);
  } else {
    console.log("Spectral-gap bijection vectors match the live implementation and clean-room verifier.");
  }
}
