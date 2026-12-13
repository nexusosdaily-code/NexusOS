// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).
import { describe, expect, it } from "vitest";
import { CE_TABLE, NM_MAX, NM_MIN } from "@shared/wnsp-model";
import { encodeUnicodeCE } from "@shared/unicode-ce";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_BITS,
  SPECTRAL_GAP_KEY_CHECK_SLOTS,
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  SPECTRAL_GAP_PROFILE,
  SPECTRAL_GAP_SUB_STATES,
  SPECTRAL_GAP_TOTAL_BITS,
  SPECTRAL_GAP_TOTAL_STATES,
  SpectralGapError,
  decodeBytesFromSpectralCarrier,
  decodeKeyCheckFromSpectralGap,
  decodeUnicodeSpectralGap,
  encodeBytesToSpectralCarrier,
  encodeKeyCheckToSpectralGap,
  encodeUnicodeSpectralGap,
  pack51BitsToWavelength,
  packSpectralGap,
  tryEncodeKeyCheckToSpectralGap,
  unpackSpectralGap,
  unpackWavelengthTo51Bits,
} from "@shared/wls-spectral-gap";

describe("WLS_SPECTRAL_GAP/1 — exact 51-bit spectral-gap packing", () => {
  it("matches the documented 128 × 2^44 = 2^51 state space", () => {
    expect(SPECTRAL_GAP_BINS).toBe(128);
    expect(SPECTRAL_GAP_BITS).toBe(44);
    expect(SPECTRAL_GAP_TOTAL_BITS).toBe(51);
    expect(SPECTRAL_GAP_SUB_STATES).toBe(17_592_186_044_416n);
    expect(SPECTRAL_GAP_TOTAL_STATES).toBe(2_251_799_813_685_248n);
  });

  it("round-trips min, max, and boundary 44-bit values with zero rounding drift across all 128 bins", () => {
    const probes = [
      0n,
      1n,
      2n,
      0x10ffffn,
      (1n << 21n) - 1n,
      1n << 32n,
      (1n << 43n) - 1n,
      1n << 43n,
      SPECTRAL_GAP_MAX_GAP_VALUE - 1n,
      SPECTRAL_GAP_MAX_GAP_VALUE,
    ];
    for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
      const base = CE_TABLE[bin];
      for (const gapValue of probes) {
        const nm = packSpectralGap(bin, gapValue);
        expect(nm).toBeGreaterThanOrEqual(base);
        expect(nm).toBeLessThan(base + 3.125);
        expect(nm).toBeGreaterThanOrEqual(NM_MIN);
        expect(nm).toBeLessThan(NM_MAX);
        const unpacked = unpackSpectralGap(nm);
        expect(unpacked).toEqual({ bin, gapValue, baseNm: base });
      }
    }
  });

  it("distinguishes adjacent 44-bit states even at bin 127 near 780 nm", () => {
    const a = packSpectralGap(127, SPECTRAL_GAP_MAX_GAP_VALUE - 1n);
    const b = packSpectralGap(127, SPECTRAL_GAP_MAX_GAP_VALUE);
    expect(a).not.toBe(b);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(780);
    expect(unpackSpectralGap(a).gapValue).toBe(SPECTRAL_GAP_MAX_GAP_VALUE - 1n);
    expect(unpackSpectralGap(b).gapValue).toBe(SPECTRAL_GAP_MAX_GAP_VALUE);
  });

  it("round-trips 51-bit values cleanly", () => {
    const values = [0n, 1n, 0x123456789abcden & SPECTRAL_GAP_MAX_51BIT_VALUE, SPECTRAL_GAP_MAX_51BIT_VALUE];
    for (const v of values) {
      const nm = pack51BitsToWavelength(v);
      expect(unpackWavelengthTo51Bits(nm)).toBe(v);
    }
  });

  it("fails closed on out-of-range, non-finite, or off-grid wavelengths", () => {
    expect(() => packSpectralGap(-1, 0n)).toThrow(SpectralGapError);
    expect(() => packSpectralGap(128, 0n)).toThrow(SpectralGapError);
    expect(() => packSpectralGap(0, -1n)).toThrow(SpectralGapError);
    expect(() => packSpectralGap(0, SPECTRAL_GAP_SUB_STATES)).toThrow(SpectralGapError);

    expect(() => unpackSpectralGap(NaN)).toThrow(SpectralGapError);
    expect(() => unpackSpectralGap(Infinity)).toThrow(SpectralGapError);
    expect(() => unpackSpectralGap(379.999)).toThrow(SpectralGapError);
    expect(() => unpackSpectralGap(780)).toThrow(SpectralGapError);
    // Offset >= 2.0 nm sits inside the 3.125 nm bin but outside the 44-bit sub-grid
    expect(() => unpackSpectralGap(380 + 2.5)).toThrow(SpectralGapError);
    // Half-ULP offset at the violet end (2^-44 nm) is not on the 2^-43 nm grid
    expect(() => unpackSpectralGap(380 + 2 ** -44)).toThrow(SpectralGapError);
  });
});

describe("WLS_SPECTRAL_GAP/1 — single-wavelength Unicode + 23-bit metadata", () => {
  it("encodes ASCII, Māori macrons, Greek, CJK, ancient scripts, and emoji as 1 wavelength per character", () => {
    const sample = "Te Rata Pou · Māori Ψ(52,3,V) 日本語 𐀀 𓂀 🌊";
    const expectedChars = Array.from(sample);
    const wavelengths = encodeUnicodeSpectralGap(sample, { laneId: 2, includePosition: true });

    expect(wavelengths.length).toBe(expectedChars.length);
    const decoded = decodeUnicodeSpectralGap(wavelengths);
    expect(decoded.profile).toBe(SPECTRAL_GAP_PROFILE);
    expect(decoded.text).toBe(sample);
    expect(decoded.entries.length).toBe(expectedChars.length);
    decoded.entries.forEach((entry, idx) => {
      expect(entry.laneId).toBe(2);
      expect(entry.sequenceTag).toBe(idx);
      expect(entry.bin).toBe(expectedChars[idx].codePointAt(0)! % 128);
    });
  });

  it("distinguishes reordered text when includePosition is true while keeping the same CE128 bins", () => {
    const abc = encodeUnicodeSpectralGap("abc", { includePosition: true });
    const cba = encodeUnicodeSpectralGap("cba", { includePosition: true });
    const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
    expect(mean(abc)).not.toBe(mean(cba));
    expect(decodeUnicodeSpectralGap(abc).text).toBe("abc");
    expect(decodeUnicodeSpectralGap(cba).text).toBe("cba");
  });

  it("rejects unpaired surrogates, invalid lanes, and tampered bins", () => {
    expect(() => encodeUnicodeSpectralGap("\ud800")).toThrow(SpectralGapError);
    expect(() => encodeUnicodeSpectralGap("\udfff")).toThrow(SpectralGapError);
    expect(() => encodeUnicodeSpectralGap("ok", { laneId: 16 })).toThrow(SpectralGapError);

    // Tamper the bin of an encoded 'A' (codePoint 65, expected bin 65) to bin 66
    const badNm = packSpectralGap(66, 65n);
    expect(() => decodeUnicodeSpectralGap([badNm])).toThrow(SpectralGapError);
  });

  it("leaves legacy CE_TABLE and encodeUnicodeCE untouched", () => {
    expect(CE_TABLE[0]).toBe(380);
    expect(CE_TABLE[1]).toBe(383.125);
    const legacy = encodeUnicodeCE("Māori");
    expect(legacy.frames.length).toBeGreaterThan(5); // UTF-8 multi-byte legacy profile unchanged
  });
});

describe("WLS_SPECTRAL_GAP/1 — keyed spectral carrier for encrypted bytes", () => {
  const keyA = Uint8Array.from({ length: 32 }, (_, i) => (i * 17 + 3) & 0xff);
  const keyB = Uint8Array.from({ length: 32 }, (_, i) => (i * 17 + 4) & 0xff);

  it("round-trips empty, short, boundary, and multi-kilobyte byte payloads unkeyed and keyed", async () => {
    const lengths = [0, 1, 6, 7, 13, 51, 64, 512, 4321];
    for (const len of lengths) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 131 + 29) & 0xff);

      const plainCarrier = await encodeBytesToSpectralCarrier(bytes);
      expect(plainCarrier.keyed).toBe(false);
      for (const nm of plainCarrier.wavelengths) {
        expect(nm).toBeGreaterThanOrEqual(NM_MIN);
        expect(nm).toBeLessThan(NM_MAX);
      }
      expect(await decodeBytesFromSpectralCarrier(plainCarrier)).toEqual(bytes);

      const keyedCarrier = await encodeBytesToSpectralCarrier(bytes, {
        carrierKey: keyA,
        context: "p2p:session-1:file",
      });
      expect(keyedCarrier.keyed).toBe(true);
      if (len > 0) {
        expect(keyedCarrier.wavelengths).not.toEqual(plainCarrier.wavelengths);
      }
      expect(
        await decodeBytesFromSpectralCarrier(keyedCarrier, {
          carrierKey: keyA,
          context: "p2p:session-1:file",
        }),
      ).toEqual(bytes);
    }
  });

  it("produces different wavelength streams for different keys or contexts and rejects wrong-key padding", async () => {
    const ciphertext = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 9) & 0xff);
    const a = await encodeBytesToSpectralCarrier(ciphertext, { carrierKey: keyA, context: "notes" });
    const b = await encodeBytesToSpectralCarrier(ciphertext, { carrierKey: keyB, context: "notes" });
    const c = await encodeBytesToSpectralCarrier(ciphertext, { carrierKey: keyA, context: "file" });

    expect(a.wavelengths).not.toEqual(b.wavelengths);
    expect(a.wavelengths).not.toEqual(c.wavelengths);

    // Decoding with wrong key either throws on non-zero padding bits or yields different bytes
    try {
      const wrong = await decodeBytesFromSpectralCarrier(a, { carrierKey: keyB, context: "notes" });
      expect(wrong).not.toEqual(ciphertext);
    } catch (err) {
      expect(err).toBeInstanceOf(SpectralGapError);
    }
  });

  it("fails closed on missing key, unexpected key, length mismatch, or non-zero padding", async () => {
    const bytes = new Uint8Array([0xaa, 0xbb]);
    const keyed = await encodeBytesToSpectralCarrier(bytes, { carrierKey: keyA, context: "ctx" });
    await expect(decodeBytesFromSpectralCarrier(keyed)).rejects.toThrow(SpectralGapError);

    const unkeyed = await encodeBytesToSpectralCarrier(bytes);
    await expect(decodeBytesFromSpectralCarrier(unkeyed, { carrierKey: keyA })).rejects.toThrow(SpectralGapError);

    // Flip the lowest padding bit in the single 51-bit slot (16 data bits + 35 zero pad bits)
    const tamperedSlot = unpackWavelengthTo51Bits(unkeyed.wavelengths[0]) | 1n;
    const tampered = { ...unkeyed, wavelengths: [pack51BitsToWavelength(tamperedSlot)] };
    await expect(decodeBytesFromSpectralCarrier(tampered)).rejects.toThrow(SpectralGapError);

    await expect(
      decodeBytesFromSpectralCarrier({ ...unkeyed, byteLength: 99 }),
    ).rejects.toThrow(SpectralGapError);
  });
});

describe("WLS_SPECTRAL_GAP/1 — deterministic 6-wavelength SHA-256 key check", () => {
  const sampleDigest = "1fd9f9a69b619ac2bc441a6c96260c5ae6dbd70d9c17d9d8edea7891f7f0a1c9";
  const flippedDigest = "1fd9f9a69b619ac2bc441a6c96260c5ae6dbd70d9c17d9d8edea7891f7f0a1c8";

  it("round-trips a 64-char SHA-256 key ID into 6 exact wavelengths and back bit-for-bit", () => {
    const check = encodeKeyCheckToSpectralGap(sampleDigest.toUpperCase());
    expect(check.profile).toBe(SPECTRAL_GAP_PROFILE);
    expect(check.hexDigest).toBe(sampleDigest);
    expect(check.wavelengths.length).toBe(SPECTRAL_GAP_KEY_CHECK_SLOTS);
    expect(check.bins.length).toBe(SPECTRAL_GAP_KEY_CHECK_SLOTS);
    for (const nm of check.wavelengths) {
      expect(nm).toBeGreaterThanOrEqual(NM_MIN);
      expect(nm).toBeLessThan(NM_MAX);
    }
    expect(decodeKeyCheckFromSpectralGap(check.wavelengths)).toBe(sampleDigest);
  });

  it("changes output on a single-bit change in the key ID", () => {
    const a = encodeKeyCheckToSpectralGap(sampleDigest);
    const b = encodeKeyCheckToSpectralGap(flippedDigest);
    expect(a.wavelengths).not.toEqual(b.wavelengths);
  });

  it("fails closed on invalid hex, wrong slot count, or non-zero padding bits", () => {
    expect(() => encodeKeyCheckToSpectralGap("not-hex")).toThrow(SpectralGapError);
    expect(() => encodeKeyCheckToSpectralGap("abcd")).toThrow(SpectralGapError);
    expect(tryEncodeKeyCheckToSpectralGap(null)).toBeNull();
    expect(tryEncodeKeyCheckToSpectralGap("short")).toBeNull();

    const check = encodeKeyCheckToSpectralGap(sampleDigest);
    expect(() => decodeKeyCheckFromSpectralGap(check.wavelengths.slice(0, 5))).toThrow(SpectralGapError);

    // Flip the lowest padding bit in slot 5 (slot 5 holds 1 data bit + 50 zero pad bits)
    const tamperedLast = pack51BitsToWavelength(unpackWavelengthTo51Bits(check.wavelengths[5]) | 1n);
    const tampered = [...check.wavelengths.slice(0, 5), tamperedLast];
    expect(() => decodeKeyCheckFromSpectralGap(tampered)).toThrow(SpectralGapError);
  });
});
