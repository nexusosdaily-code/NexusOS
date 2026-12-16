// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "@shared/wls-spectral-gap";
import {
  HUB_LANE_IDS,
  decodeHubKeyCheck,
  encodeHubKeyCheck,
  packHubWavelength,
} from "@shared/wls-spectral-gap-v2";
import {
  decodeKeyControlFrame,
  decodeLaneTextFrame,
  encodeKeyControlFrame,
  encodeLaneTextFrame,
  equalLaneFrames,
} from "@shared/wls-spectral-gap-frames";
import {
  MIN_PERCEPTUAL_DELTA_E_2000,
  PERCEPTUAL_SWATCH_PALETTE,
  SpectralResilienceError,
  decodeCanonicalSpectralText,
  decodeReedSolomonFrame,
  deltaE2000,
  deltaE76,
  encodeReedSolomonFrame,
  serializeCanonicalSpectralText,
  swatchForSpectralBin,
  swatchForWavelength,
} from "@shared/wls-spectral-resilience";

describe("WLS_SPECTRAL_RESILIENCE/1 — CIELAB perceptual swatches", () => {
  it("guarantees minimum pairwise CIEDE2000 ΔE00 >= 15 across all 16 palette swatches", () => {
    expect(PERCEPTUAL_SWATCH_PALETTE).toHaveLength(16);
    let min00 = Number.POSITIVE_INFINITY;
    let min76 = Number.POSITIVE_INFINITY;
    for (let i = 0; i < PERCEPTUAL_SWATCH_PALETTE.length; i++) {
      for (let j = i + 1; j < PERCEPTUAL_SWATCH_PALETTE.length; j++) {
        const d00 = deltaE2000(PERCEPTUAL_SWATCH_PALETTE[i].lab, PERCEPTUAL_SWATCH_PALETTE[j].lab);
        const d76 = deltaE76(PERCEPTUAL_SWATCH_PALETTE[i].lab, PERCEPTUAL_SWATCH_PALETTE[j].lab);
        if (d00 < min00) min00 = d00;
        if (d76 < min76) min76 = d76;
      }
    }
    expect(min00).toBeGreaterThanOrEqual(MIN_PERCEPTUAL_DELTA_E_2000);
    expect(min76).toBeGreaterThanOrEqual(24);
  });

  it("maps every pair of neighboring CE128 bins (b, b+1) to perceptually distinct swatches", () => {
    for (let bin = 0; bin < 127; bin++) {
      const a = swatchForSpectralBin(bin);
      const b = swatchForSpectralBin(bin + 1);
      expect(a.index).not.toBe(b.index);
      expect(deltaE2000(a.lab, b.lab)).toBeGreaterThanOrEqual(MIN_PERCEPTUAL_DELTA_E_2000);
    }
    expect(() => swatchForSpectralBin(-1)).toThrow(RangeError);
    expect(() => swatchForSpectralBin(128)).toThrow(RangeError);
  });

  it("attaches deterministic CIELAB swatches to Lane 0 key checks and preserves them across 1-bit Hamming repair", () => {
    const fpA = "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f";
    const fpB = "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7e"; // 1-bit difference

    const checkA = encodeHubKeyCheck(fpA);
    const checkB = encodeHubKeyCheck(fpB);

    expect(checkA.swatches).toHaveLength(7);
    expect(checkB.swatches).toHaveLength(7);
    // Distinct keys must not produce identical swatch sequences
    const seqA = checkA.swatches.map((s) => s.hex).join(",");
    const seqB = checkB.swatches.map((s) => s.hex).join(",");
    expect(seqA).not.toBe(seqB);

    // Flip 1 bit in wavelength #3; Hamming(47,41) repairs it and restores the exact same swatches
    const noisy = [...checkA.wavelengths];
    noisy[3] = pack51BitsToWavelength(unpackWavelengthTo51Bits(noisy[3]) ^ (1n << 7n));
    const decoded = decodeHubKeyCheck(noisy);
    expect(decoded.fingerprintHex).toBe(fpA);
    expect(decoded.correctedErrors).toBe(1);
    expect(decoded.swatches.map((s) => s.hex)).toEqual(checkA.swatches.map((s) => s.hex));
  });

  it("keeps perceptual swatches strictly decoupled from the 51-bit carrier", () => {
    const nm = packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 0x123456789an);
    const before = unpackWavelengthTo51Bits(nm);
    const swatch = swatchForWavelength(nm);
    expect(swatch.hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(unpackWavelengthTo51Bits(nm)).toBe(before);
  });
});

describe("WLS_SPECTRAL_RESILIENCE/1 — Systematic GF(2^41) Reed-Solomon recovery", () => {
  const sampleFingerprint = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("appends systematic parity wavelengths bit-identically and recovers up to p dropped wavelengths", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const protectedFrame = encodeReedSolomonFrame(keyFrame, 2);

    expect(protectedFrame.dataLength).toBe(7);
    expect(protectedFrame.parityCount).toBe(2);
    expect(protectedFrame.frame.length).toBe(9);
    // Systematic: first 7 wavelengths are bit-exact original frame wavelengths
    for (let i = 0; i < keyFrame.length; i++) {
      expect(Object.is(protectedFrame.frame.wavelengths[i], keyFrame.wavelengths[i])).toBe(true);
    }

    // Drop 2 entire wavelengths (one missing null, one off-grid decimal-rounded float)
    const damaged: (number | null)[] = Array.from(protectedFrame.frame.wavelengths);
    damaged[1] = null;
    damaged[5] = Number(damaged[5]!.toFixed(3)); // rounded off-grid

    const recovered = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.KEY_CONTROL,
      dataLength: 7,
      parityCount: 2,
      wavelengths: damaged,
    });

    expect(recovered.correctedErasures).toBe(2);
    expect(recovered.correctedSymbolErrors).toBe(0);
    expect(equalLaneFrames(recovered.frame, keyFrame)).toBe(true);
    expect(decodeKeyControlFrame(recovered.frame).fingerprintHex).toBe(sampleFingerprint);
  });

  it("recovers unknown whole-symbol corruptions (valid on-grid wrong-value substitutions)", () => {
    const textFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Kia ora Te Rata", "private");
    const protectedFrame = encodeReedSolomonFrame(textFrame, 4);

    // Silently substitute 2 valid Lane 1 wavelengths with completely different valid Lane 1 wavelengths
    const tampered = Array.from(protectedFrame.frame.wavelengths);
    tampered[2] = packHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 0x1ffffffffffn);
    tampered[9] = packHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 0x15555555555n);

    const recovered = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.DIRECT_MESSAGING,
      dataLength: protectedFrame.dataLength,
      parityCount: 4,
      wavelengths: tampered,
    });

    expect(recovered.correctedErasures).toBe(0);
    expect(recovered.correctedSymbolErrors).toBe(2);
    expect(equalLaneFrames(recovered.frame, textFrame)).toBe(true);
    expect(decodeLaneTextFrame(recovered.frame, HUB_LANE_IDS.DIRECT_MESSAGING).text).toBe("Kia ora Te Rata");
  });

  it("recovers combined erasure + unknown whole-symbol corruption + Hamming 1-bit flip within 2e + s <= p", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const protectedFrame = encodeReedSolomonFrame(keyFrame, 3);

    const damaged: (number | null)[] = Array.from(protectedFrame.frame.wavelengths);
    // 1 known erasure (s = 1)
    damaged[0] = null;
    // 1 unknown valid-lane substitution (e = 1 -> 2e + s = 3 <= 3)
    damaged[4] = packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 0x1abcdef123n);
    // 1 single-bit flip in another slot (repaired by Hamming(47,41) before RS)
    damaged[6] = pack51BitsToWavelength(unpackWavelengthTo51Bits(damaged[6]!) ^ (1n << 11n));

    const recovered = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.KEY_CONTROL,
      dataLength: 7,
      parityCount: 3,
      wavelengths: damaged,
    });

    expect(recovered.correctedErasures).toBe(1);
    expect(recovered.correctedSymbolErrors).toBe(1);
    expect(recovered.hammingCorrectedBits).toBe(1);
    expect(equalLaneFrames(recovered.frame, keyFrame)).toBe(true);
  });

  it("fails closed when dropped or corrupted symbols exceed Reed-Solomon capacity", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const protectedFrame = encodeReedSolomonFrame(keyFrame, 2);

    // 3 erasures > 2 parity symbols -> must fail closed
    const threeDrops: (number | null)[] = Array.from(protectedFrame.frame.wavelengths);
    threeDrops[0] = null;
    threeDrops[2] = null;
    threeDrops[6] = null;
    expect(() =>
      decodeReedSolomonFrame({
        laneId: HUB_LANE_IDS.KEY_CONTROL,
        dataLength: 7,
        parityCount: 2,
        wavelengths: threeDrops,
      }),
    ).toThrow(SpectralResilienceError);

    // 2 unknown whole-symbol substitutions with p = 2 (2*2 = 4 > 2) -> must fail closed
    const twoUnknown = Array.from(protectedFrame.frame.wavelengths);
    twoUnknown[1] = packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 0x123456789an);
    twoUnknown[3] = packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 0x0fedcba987n);
    expect(() =>
      decodeReedSolomonFrame({
        laneId: HUB_LANE_IDS.KEY_CONTROL,
        dataLength: 7,
        parityCount: 2,
        wavelengths: twoUnknown,
      }),
    ).toThrow(SpectralResilienceError);

    // 1 erasure + 1 unknown error with p = 2 (2*1 + 1 = 3 > 2) -> must fail closed
    const mixedOver: (number | null)[] = Array.from(protectedFrame.frame.wavelengths);
    mixedOver[0] = null;
    mixedOver[5] = packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 0x1111111111n);
    expect(() =>
      decodeReedSolomonFrame({
        laneId: HUB_LANE_IDS.KEY_CONTROL,
        dataLength: 7,
        parityCount: 2,
        wavelengths: mixedOver,
      }),
    ).toThrow(SpectralResilienceError);
  });
});

describe("WLS_SPECTRAL_RESILIENCE/1 — Canonical non-rounding text serialization", () => {
  const sampleFingerprint = "f1e2d3c4b5a69788796a5b4c3d2e1f00a1b2c3d4e5f60718293a4b5c6d7e8f90";

  it("round-trips exact 51-bit IEEE-754 binary64 wavelengths with zero decimal rounding drift", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const text = serializeCanonicalSpectralText(keyFrame);

    // Compact ASCII format fits comfortably in a single SMS (160 chars)
    expect(text.startsWith("WLS2:L0:P0:")).toBe(true);
    expect(text.length).toBeLessThan(130);

    // Survives chat/SMS line breaks and leading/trailing spaces
    const wrapped = `  ${text.slice(0, 40)}\n${text.slice(40, 85)}\r\n${text.slice(85)}  `;
    const decoded = decodeCanonicalSpectralText(wrapped, {
      expectedLaneId: HUB_LANE_IDS.KEY_CONTROL,
    });

    expect(decoded.laneId).toBe(HUB_LANE_IDS.KEY_CONTROL);
    expect(decoded.parityCount).toBe(0);
    expect(equalLaneFrames(decoded.frame, keyFrame)).toBe(true);
    for (let i = 0; i < keyFrame.length; i++) {
      expect(Object.is(decoded.frame.wavelengths[i], keyFrame.wavelengths[i])).toBe(true);
    }
    expect(decodeKeyControlFrame(decoded.frame).fingerprintHex).toBe(sampleFingerprint);
  });

  it("recovers a smudged or dropped token in an RS-protected canonical text string and verifies checksum", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const protectedFrame = encodeReedSolomonFrame(keyFrame, 2);
    const text = serializeCanonicalSpectralText(protectedFrame);

    expect(text.startsWith("WLS2:L0:P2:")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(160);

    // Smudge token #3 completely (simulating chat/SMS truncation or OCR miss)
    const parts = text.split(":");
    const tokens = parts[3].split("-");
    tokens[3] = "???";
    const smudged = `${parts[0]}:${parts[1]}:${parts[2]}:${tokens.join("-")}:${parts[4]}`;

    const recovered = decodeCanonicalSpectralText(smudged, {
      expectedLaneId: HUB_LANE_IDS.KEY_CONTROL,
    });
    expect(recovered.recoveredErasures).toBe(1);
    expect(recovered.canonicalText).toBe(text);
    expect(equalLaneFrames(recovered.frame, keyFrame)).toBe(true);
    expect(decodeKeyControlFrame(recovered.frame).fingerprintHex).toBe(sampleFingerprint);
  });

  it("fails closed on tampering, checksum mismatch, cross-lane mismatch, or reserved lanes", () => {
    const keyFrame = encodeKeyControlFrame(sampleFingerprint);
    const p0Text = serializeCanonicalSpectralText(keyFrame);

    // Tamper 1 character in P0 payload -> fails closed
    const lastChar = p0Text.slice(-1);
    const flippedChecksum = `${p0Text.slice(0, -1)}${lastChar === "a" ? "b" : "a"}`;
    expect(() => decodeCanonicalSpectralText(flippedChecksum)).toThrow(SpectralResilienceError);

    // Cross-lane mismatch -> fails closed
    expect(() =>
      decodeCanonicalSpectralText(p0Text, { expectedLaneId: HUB_LANE_IDS.FINANCIAL_RECEIPT }),
    ).toThrow(SpectralResilienceError);

    // Reserved lane L6 -> fails closed
    const reservedLaneText = p0Text.replace("WLS2:L0:", "WLS2:L6:");
    expect(() => decodeCanonicalSpectralText(reservedLaneText)).toThrow(SpectralResilienceError);

    // Tampered checksum on P2 frame -> fails closed even though tokens are valid
    const p2Text = serializeCanonicalSpectralText(encodeReedSolomonFrame(keyFrame, 2));
    const p2BadChecksum = `${p2Text.slice(0, -1)}${p2Text.endsWith("0") ? "1" : "0"}`;
    expect(() => decodeCanonicalSpectralText(p2BadChecksum)).toThrow(SpectralResilienceError);
  });
});
