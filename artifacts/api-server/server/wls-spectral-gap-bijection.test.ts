// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  pack51BitsToWavelength,
  packSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
} from "@shared/wls-spectral-gap";
import {
  HILBERT_AUX_MAX_BYTE,
  HILBERT_AUX_VALID_STATES,
  HILBERT_OAM_COUNT,
  HILBERT_OAM_MAX,
  HILBERT_TUPLE_BYTES,
  HILBERT_TUPLE_MAX_59BIT_VALUE,
  HILBERT_TUPLE_STRIDE,
  HILBERT_TUPLE_TOTAL_STATES,
  HilbertTupleError,
  SPECTRAL_GAP_TUPLE_PROFILE,
  assertHilbertTupleFrame,
  computeHilbertTupleFrameAnchor,
  createHilbertTupleFrame,
  float64ToIeee754Hex,
  fromHilbertTupleFloat64Array,
  ieee754HexToFloat64,
  isHilbertTupleFrame,
  packHilbertAuxByte,
  packHilbertTuple,
  packHilbertTuple59,
  packHilbertTupleBytes,
  packHilbertTupleFrameToBuffer,
  packHilbertTupleFromBin,
  sliceHilbertTupleFrame,
  unpackHilbertAuxByte,
  unpackHilbertTuple59,
  unpackHilbertTupleBytes,
  unpackHilbertTupleFrame,
  unpackHilbertTupleFrameFromBuffer,
} from "@shared/wls-spectral-gap-tuples";
import {
  CleanRoomVerifierError,
  cleanDecodeAuxByte,
  cleanDecodeIeee754Hex,
  cleanDecodeTuple59,
  cleanDecodeTupleBytes,
  cleanDecodeTupleFrameBuffer,
  cleanDecodeWavelength51,
  cleanEncodeWavelength51,
  verifyGoldenBijectionVectors,
} from "@shared/wls-spectral-gap-clean-verifier";
import {
  BIN42_512NM_GAP_VALUE,
  SPECTRAL_GAP_BIJECTION_VECTORS_PATH,
  generateSpectralGapBijectionVectors,
  serializeSpectralGapBijectionVectors,
} from "../../../scripts/wls-spectral-gap-bijection-vectors";
import type { WlsPolarisation, WlsPropagationDir } from "@shared/wls-pq-envelope";

/** Deterministic xorshift64* PRNG for reproducible property-based testing. */
function makePrng(seed: bigint): () => bigint {
  let state = seed;
  return () => {
    state ^= state >> 12n;
    state ^= (state << 25n) & 0xffff_ffff_ffff_ffffn;
    state ^= state >> 27n;
    return (state * 0x2545f4914f6cdd1dn) & 0xffff_ffff_ffff_ffffn;
  };
}

describe("WLS_SPECTRAL_GAP/1 & WLS_SPECTRAL_GAP_TUPLES/1 — formal bijection verification", () => {
  it("proves exact injectivity, strict monotonicity, and round-trip invertibility across all 128 CE128 bins", () => {
    const gapProbes = [
      0n,
      1n,
      2n,
      0x10ffffn,
      (1n << 21n) - 1n,
      1n << 21n,
      1n << 32n,
      (1n << 43n) - 1n,
      1n << 43n,
      SPECTRAL_GAP_MAX_GAP_VALUE - 2n,
      SPECTRAL_GAP_MAX_GAP_VALUE - 1n,
      SPECTRAL_GAP_MAX_GAP_VALUE,
    ];

    let prevNm = -Infinity;
    let prev51 = -1n;

    for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
      for (const gapValue of gapProbes) {
        const nm = packSpectralGap(bin, gapValue);
        const bits51 = (BigInt(bin) << 44n) | gapValue;

        // Strict monotonicity implies injectivity across the ordered domain
        expect(nm).toBeGreaterThan(prevNm);
        expect(bits51).toBeGreaterThan(prev51);
        prevNm = nm;
        prev51 = bits51;

        // Exact inverse in main encoder
        const unpacked = unpackSpectralGap(nm);
        expect(unpacked.bin).toBe(bin);
        expect(unpacked.gapValue).toBe(gapValue);
        expect(unpackWavelengthTo51Bits(nm)).toBe(bits51);
        expect(pack51BitsToWavelength(bits51)).toBe(nm);

        // Exact agreement with independent bit-level clean-room encoder & decoder
        const cleanEnc = cleanEncodeWavelength51(bin, gapValue);
        expect(cleanEnc.lambdaNm).toBe(nm);
        expect(cleanEnc.ieee754Hex).toBe(float64ToIeee754Hex(nm));

        const cleanDec = cleanDecodeWavelength51(nm);
        expect(cleanDec.bin).toBe(bin);
        expect(cleanDec.gapValue).toBe(gapValue);
        expect(cleanDec.wavelength51).toBe(bits51);
      }
    }
  });

  it("proves exact IEEE-754 ULP boundary behavior across the 512.0 nm transition inside Bin 42", () => {
    // Bin 42 base = 511.25 nm; 512.0 nm sits at gapValue = 3 * 2^41 = 0x60000000000
    const nmAt512 = packSpectralGap(42, BIN42_512NM_GAP_VALUE);
    expect(nmAt512).toBe(512.0);
    expect(float64ToIeee754Hex(nmAt512)).toBe("4080000000000000");

    // Exhaustive neighborhood around 512 nm: ±64 grid points
    let prev = -Infinity;
    for (let delta = -64n; delta <= 64n; delta++) {
      const gap = BIN42_512NM_GAP_VALUE + delta;
      const nm = packSpectralGap(42, gap);
      expect(nm).toBeGreaterThan(prev);
      prev = nm;

      const u = unpackSpectralGap(nm);
      expect(u.bin).toBe(42);
      expect(u.gapValue).toBe(gap);

      const clean = cleanDecodeWavelength51(nm);
      expect(clean.bin).toBe(42);
      expect(clean.gapValue).toBe(gap);
      expect(clean.exponent).toBe(delta < 0n ? 8 : 9);

      // Below 512 nm (e = 8, ulp = 2^-44), adding a half-step (2^-44) yields a distinct
      // IEEE-754 float64 that MUST fail closed in both the main decoder and clean-room verifier.
      if (delta < 0n) {
        const halfUlpOffGrid = nm + 2 ** -44;
        expect(halfUlpOffGrid).not.toBe(nm);
        expect(() => unpackSpectralGap(halfUlpOffGrid)).toThrow();
        expect(() => cleanDecodeWavelength51(halfUlpOffGrid)).toThrow(CleanRoomVerifierError);
      }
    }
  });

  it("exhaustively verifies all 200 valid auxiliary coordinates and rejects all 56 reserved auxByte values", () => {
    const pols: readonly WlsPolarisation[] = ["H", "V"];
    const dirs: readonly WlsPropagationDir[] = ["+k", "-k"];
    const seenBytes = new Set<number>();

    for (let oam = 0; oam < HILBERT_OAM_COUNT; oam++) {
      for (const pol of pols) {
        for (const dir of dirs) {
          const aux = packHilbertAuxByte(oam, pol, dir);
          expect(aux).toBeGreaterThanOrEqual(0);
          expect(aux).toBeLessThanOrEqual(HILBERT_AUX_MAX_BYTE);
          seenBytes.add(aux);

          const unpacked = unpackHilbertAuxByte(aux);
          expect(unpacked.oam).toBe(oam);
          expect(unpacked.pol).toBe(pol);
          expect(unpacked.dir).toBe(dir);

          const clean = cleanDecodeAuxByte(aux);
          expect(clean.oam).toBe(oam);
          expect(clean.pol).toBe(pol);
          expect(clean.dir).toBe(dir);
        }
      }
    }

    expect(seenBytes.size).toBe(HILBERT_AUX_VALID_STATES);
    expect(HILBERT_TUPLE_TOTAL_STATES).toBe((1n << 51n) * 200n);

    // Every reserved auxByte 200..255 (OAM 50..63) MUST fail closed
    for (let reserved = HILBERT_AUX_VALID_STATES; reserved <= 255; reserved++) {
      expect(() => unpackHilbertAuxByte(reserved)).toThrow(HilbertTupleError);
      expect(() => cleanDecodeAuxByte(reserved)).toThrow(CleanRoomVerifierError);
    }
  });

  it("proves property-based round-trip bijection over 2,048 deterministic random 59-bit Hilbert tuples", () => {
    const next = makePrng(0x574c535f48494c42n);
    const pols: readonly WlsPolarisation[] = ["H", "V"];
    const dirs: readonly WlsPropagationDir[] = ["+k", "-k"];

    for (let i = 0; i < 2048; i++) {
      const r1 = next();
      const r2 = next();
      const bin = Number(r1 & 0x7fn);
      const gapValue = (r1 >> 7n) & SPECTRAL_GAP_MAX_GAP_VALUE;
      const oam = Number(r2 % BigInt(HILBERT_OAM_COUNT));
      const pol = pols[Number((r2 >> 8n) & 1n)];
      const dir = dirs[Number((r2 >> 9n) & 1n)];

      const tuple = packHilbertTupleFromBin({ bin, gapValue, oam, pol, dir });
      expect(tuple.profile).toBe(SPECTRAL_GAP_TUPLE_PROFILE);

      // 59-bit round-trip
      const packed59 = packHilbertTuple59({
        lambdaNm: tuple.lambdaNm,
        oam: tuple.oam,
        pol: tuple.pol,
        dir: tuple.dir,
      });
      expect(packed59).toBe(tuple.packed59);
      const from59 = unpackHilbertTuple59(packed59);
      expect(from59).toEqual(tuple);

      // 9-byte canonical binary round-trip
      const bytes = packHilbertTupleBytes({
        lambdaNm: tuple.lambdaNm,
        oam: tuple.oam,
        pol: tuple.pol,
        dir: tuple.dir,
      });
      expect(bytes.byteLength).toBe(HILBERT_TUPLE_BYTES);
      const fromBytes = unpackHilbertTupleBytes(bytes);
      expect(fromBytes).toEqual(tuple);

      // Clean-room independent verification on both 59-bit and 9-byte forms
      const clean59 = cleanDecodeTuple59(packed59);
      const cleanBytes = cleanDecodeTupleBytes(bytes);
      expect(clean59.bin).toBe(bin);
      expect(clean59.gapValue).toBe(gapValue);
      expect(clean59.oam).toBe(oam);
      expect(clean59.pol).toBe(pol);
      expect(clean59.dir).toBe(dir);
      expect(cleanBytes).toEqual(clean59);
    }
  });

  it("fails closed on out-of-range coordinates, -0, off-grid wavelengths, and corrupted 59-bit/9-byte inputs", () => {
    const validNm = packSpectralGap(0, 0n);

    // Invalid OAM
    for (const badOam of [-1, HILBERT_OAM_MAX + 1, 63, 1.5, NaN, Infinity, -0]) {
      expect(() =>
        packHilbertTuple({ lambdaNm: validNm, oam: badOam, pol: "H", dir: "+k" }),
      ).toThrow(HilbertTupleError);
    }

    // Invalid polarisation & direction
    expect(() =>
      packHilbertTuple({ lambdaNm: validNm, oam: 0, pol: "L" as WlsPolarisation, dir: "+k" }),
    ).toThrow(HilbertTupleError);
    expect(() =>
      packHilbertTuple({ lambdaNm: validNm, oam: 0, pol: "H", dir: "0k" as WlsPropagationDir }),
    ).toThrow(HilbertTupleError);

    // Off-grid & out-of-range wavelengths
    for (const badNm of [NaN, Infinity, -Infinity, 379.999, 780, 380 + 2 ** -44, 512 - 2 ** -44, 380 + 2.0]) {
      expect(() =>
        packHilbertTuple({ lambdaNm: badNm, oam: 0, pol: "H", dir: "+k" }),
      ).toThrow(HilbertTupleError);
    }

    // Invalid packed59
    expect(() => unpackHilbertTuple59(-1n)).toThrow(HilbertTupleError);
    expect(() => unpackHilbertTuple59(1n << 59n)).toThrow(HilbertTupleError);
    expect(() => unpackHilbertTuple59(HILBERT_TUPLE_MAX_59BIT_VALUE + 1n)).toThrow(HilbertTupleError);
    expect(() => cleanDecodeTuple59(HILBERT_TUPLE_MAX_59BIT_VALUE + 1n)).toThrow(CleanRoomVerifierError);

    // Invalid byte lengths
    expect(() => unpackHilbertTupleBytes(new Uint8Array(8))).toThrow(HilbertTupleError);
    expect(() => unpackHilbertTupleBytes(new Uint8Array(10))).toThrow(HilbertTupleError);
    expect(() => cleanDecodeTupleBytes(new Uint8Array(8))).toThrow(CleanRoomVerifierError);
  });

  it("supports zero-copy Float64Array HilbertTupleFrame slicing, WLSHT001 buffer round-trip, and mutation rejection", () => {
    const inputs = [
      { lambdaNm: packSpectralGap(0, 0n), oam: 0, pol: "H" as const, dir: "+k" as const },
      { lambdaNm: packSpectralGap(42, BIN42_512NM_GAP_VALUE - 1n), oam: 12, pol: "V" as const, dir: "+k" as const },
      { lambdaNm: packSpectralGap(42, BIN42_512NM_GAP_VALUE), oam: 37, pol: "H" as const, dir: "-k" as const },
      { lambdaNm: packSpectralGap(127, SPECTRAL_GAP_MAX_GAP_VALUE), oam: 49, pol: "V" as const, dir: "-k" as const },
    ];

    const frame = createHilbertTupleFrame(inputs);
    expect(isHilbertTupleFrame(frame)).toBe(true);
    expect(frame.length).toBe(4);
    expect(frame.stride).toBe(HILBERT_TUPLE_STRIDE);

    // Zero-copy slice shares the exact underlying ArrayBuffer
    const sub = sliceHilbertTupleFrame(frame, 1, 3);
    expect(sub.data.buffer).toBe(frame.data.buffer);
    expect(sub.length).toBe(2);
    expect(unpackHilbertTupleFrame(sub).map((t) => t.oam)).toEqual([12, 37]);

    // Zero-copy WLSHT001 binary buffer round-trip + clean-room decode
    const buf = packHilbertTupleFrameToBuffer(frame);
    const restored = unpackHilbertTupleFrameFromBuffer(buf);
    expect(restored.data.buffer).toBe(buf);
    expect(computeHilbertTupleFrameAnchor(restored)).toBe(computeHilbertTupleFrameAnchor(frame));

    const cleanTuples = cleanDecodeTupleFrameBuffer(buf);
    expect(cleanTuples.length).toBe(4);
    expect(cleanTuples.map((t) => t.oam)).toEqual([0, 12, 37, 49]);
    expect(cleanTuples.map((t) => t.pol)).toEqual(["H", "V", "H", "V"]);
    expect(cleanTuples.map((t) => t.dir)).toEqual(["+k", "+k", "-k", "-k"]);

    // Mutating the backing Float64Array to an out-of-range OAM fails closed immediately
    const mutable = new Float64Array(frame.data);
    const wrapped = fromHilbertTupleFloat64Array(mutable);
    expect(isHilbertTupleFrame(wrapped)).toBe(true);
    mutable[1] = 50; // reserved OAM
    expect(isHilbertTupleFrame(wrapped)).toBe(false);
    expect(() => assertHilbertTupleFrame(wrapped)).toThrow(HilbertTupleError);

    // Corrupted WLSHT001 buffer fails closed in both main and clean-room decoders
    const badTail = new ArrayBuffer(buf.byteLength + 8);
    new Uint8Array(badTail).set(new Uint8Array(buf));
    expect(() => unpackHilbertTupleFrameFromBuffer(badTail)).toThrow(HilbertTupleError);
    expect(() => cleanDecodeTupleFrameBuffer(badTail)).toThrow(CleanRoomVerifierError);
  });
});

describe("Independent clean-room verifier isolation & committed golden vectors", () => {
  it("statically enforces that shared/wls-spectral-gap-clean-verifier.ts has zero imports or requires", () => {
    const cleanPath = resolve(process.cwd(), "shared/wls-spectral-gap-clean-verifier.ts");
    const source = readFileSync(cleanPath, "utf8");
    // Strip block comments and line comments before scanning for import/require statements
    const stripped = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(stripped).not.toMatch(/\bimport\s+[\s\S]*?\bfrom\b/);
    expect(stripped).not.toMatch(/\bimport\s*\(/);
    expect(stripped).not.toMatch(/\brequire\s*\(/);
  });

  it("matches committed docs/wls-spectral-gap-bijection-vectors.json byte-for-byte and passes 100% in the clean-room verifier", () => {
    const committedText = readFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, "utf8");
    const generated = generateSpectralGapBijectionVectors();
    const generatedText = serializeSpectralGapBijectionVectors(generated);
    expect(committedText).toBe(generatedText);

    const parsed = JSON.parse(committedText) as Record<string, unknown>;
    const report = verifyGoldenBijectionVectors(parsed);
    expect(report.passed).toBe(true);
    expect(report.binBoundaryCount).toBe(SPECTRAL_GAP_BINS * 2); // 256 boundary entries across all 128 bins
    expect(report.ulp512TransitionCount).toBe(7);
    expect(report.tupleVectorCount).toBe(38);
    expect(report.frameTupleCount).toBe(4);
    expect(report.negativeRejectionCount).toBeGreaterThanOrEqual(15);

    // Mutating any single bit of a positive vector's IEEE-754 hex causes the clean-room verifier to reject it
    const mutated = structuredClone(parsed) as {
      binBoundaryVectors: { ieee754Hex: string }[];
    };
    const orig = mutated.binBoundaryVectors[0].ieee754Hex;
    const flipped = (BigInt(`0x${orig}`) ^ 1n).toString(16).padStart(16, "0");
    mutated.binBoundaryVectors[0].ieee754Hex = flipped;
    expect(() => verifyGoldenBijectionVectors(mutated)).toThrow(CleanRoomVerifierError);

    // Sanity check hex round-trip helper
    expect(ieee754HexToFloat64(float64ToIeee754Hex(512.0))).toBe(512.0);
    expect(cleanDecodeIeee754Hex("4080000000000000").bin).toBe(42);
    expect(SPECTRAL_GAP_MAX_51BIT_VALUE).toBe((1n << 51n) - 1n);
  });

  it("passes 100% in the zero-dependency Python clean-room verifier (scripts/verify_spectral_gap_cleanroom.py)", () => {
    const scriptPath = resolve(process.cwd(), "scripts/verify_spectral_gap_cleanroom.py");
    const stdout = execFileSync("python3", [scriptPath, SPECTRAL_GAP_BIJECTION_VECTORS_PATH], {
      encoding: "utf8",
    });
    const report = JSON.parse(stdout) as Record<string, unknown>;
    expect(report.verifier).toBe("python-cleanroom/1");
    expect(report.passed).toBe(true);
    expect(report.binBoundaryCount).toBe(SPECTRAL_GAP_BINS * 2);
    expect(report.ulp512TransitionCount).toBe(7);
    expect(report.tupleVectorCount).toBe(38);
    expect(report.frameTupleCount).toBe(4);
    expect(report.negativeRejectionCount).toBeGreaterThanOrEqual(15);
  });
});
