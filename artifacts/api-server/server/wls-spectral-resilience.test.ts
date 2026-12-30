// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import {
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  pack51BitsToWavelength,
  unpackWavelengthTo51Bits,
} from "@shared/wls-spectral-gap";
import {
  HUB_LANE_IDS,
  Q51_SQUEEZING_PROFILE,
  Q51_SQUEEZING_PROFILES,
  SpectralGapV2Error,
  bchDecode47,
  bchEncode35,
  decodeHubKeyCheck,
  encodeHubKeyCheck,
  getQ51SqueezingDescriptor,
  packHubWavelength,
  packSqueezedHubWavelength,
  unpackHubWavelength,
  unpackSqueezedHubWavelength,
  type HubActiveLaneId,
  type Q51SqueezingLevel,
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
  TWO_MODE_MIX_PROFILE,
  decodeCanonicalSpectralText,
  decodeReedSolomonFrame,
  decodeTwoModeBurstProtectedFrames,
  deinterleaveTwoModeWavelengths,
  deltaE2000,
  deltaE76,
  encodeReedSolomonFrame,
  encodeTwoModeBurstProtectedFrames,
  mixTwoModeQ51Word,
  mixTwoModeWavelengthPair,
  mixTwoModeWavelengthStreams,
  serializeCanonicalSpectralText,
  swatchForSpectralBin,
  swatchForWavelength,
  unmixTwoModeQ51Word,
  unmixTwoModeWavelengthPair,
  unmixTwoModeWavelengthStreams,
} from "@shared/wls-spectral-resilience";
import {
  SpectralLaneTypeError,
  compileWlsSpectralGap,
  runWlsSpectralGap,
} from "@shared/wls-spectral-gap-runtime";
import {
  P2P_ADAPTIVE_FEC_VERSION,
  decodeP2PTwoModeChunkPair,
  encodeP2PTwoModeChunkPair,
  negotiateP2PResilienceProfile,
  recommendSqueezingLevelForTelemetry,
} from "@shared/p2p-adaptive-telemetry";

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

describe("WLS_Q51_SQUEEZING/1 — Variable squeezing profiles (r = 0, 1, 2) (#33, #34, #35)", () => {
  const activeLanes: readonly HubActiveLaneId[] = [
    HUB_LANE_IDS.KEY_CONTROL,
    HUB_LANE_IDS.DIRECT_MESSAGING,
    HUB_LANE_IDS.P2P_FILE_SHARING,
    HUB_LANE_IDS.PRIVATE_CALL_STREAM,
    HUB_LANE_IDS.WAVE_VAULT,
    HUB_LANE_IDS.FINANCIAL_RECEIPT,
    HUB_LANE_IDS.EXTENDED_LANE,
  ];

  it("allocates exact 47-bit interior budgets across r = 0, 1, 2 and preserves bit-identical r = 1 legacy framing", () => {
    expect(Q51_SQUEEZING_PROFILES[0]).toMatchObject({
      r: 0,
      name: "coherent",
      payloadBits: 47,
      parityBits: 0,
      codewordBits: 47,
      correctableBits: 0,
      legacyCompatible: false,
    });
    expect(Q51_SQUEEZING_PROFILES[1]).toMatchObject({
      r: 1,
      name: "standard",
      payloadBits: 41,
      parityBits: 6,
      codewordBits: 47,
      correctableBits: 1,
      legacyCompatible: true,
    });
    expect(Q51_SQUEEZING_PROFILES[2]).toMatchObject({
      r: 2,
      name: "deep_squeezed",
      payloadBits: 35,
      parityBits: 12,
      codewordBits: 47,
      correctableBits: 2,
      legacyCompatible: false,
    });

    for (const laneId of activeLanes) {
      for (const r of [0, 1, 2] as const) {
        const desc = getQ51SqueezingDescriptor(r);
        const samples = [0n, 1n, desc.maxPayload >> 1n, desc.maxPayload & 0x555555555555n, desc.maxPayload];
        for (const payload of samples) {
          const nm = packSqueezedHubWavelength(laneId, payload, r);
          const unpacked = unpackSqueezedHubWavelength(nm, r);
          expect(unpacked.profile).toBe(Q51_SQUEEZING_PROFILE);
          expect(unpacked.r).toBe(r);
          expect(unpacked.laneId).toBe(laneId);
          expect(unpacked.payload).toBe(payload);
          expect(unpacked.payloadBits).toBe(desc.payloadBits);
          expect(unpacked.parityBits).toBe(desc.parityBits);
          expect(unpacked.correctedBits).toBe(0);
          expect(unpacked.correctedBitPositions).toEqual([]);

          if (r === 1) {
            const legacyNm = packHubWavelength(laneId, payload);
            expect(Object.is(nm, legacyNm)).toBe(true);
            const legacyUnpacked = unpackHubWavelength(nm);
            expect(legacyUnpacked.data41).toBe(payload);
          }
        }
      }
    }
  });

  it("exhaustively repairs every 1-bit flip (47/47) and every 2-bit flip (1,081/1,081) in r = 2 BCH(47,35,t=2)", () => {
    const payload = 0x5a3c9e12fn; // 35-bit test value
    const cleanCw = bchEncode35(payload);
    expect(bchDecode47(cleanCw)).toEqual({ data35: payload, correctedBitPositions: [] });

    // All 47 single-bit errors
    for (let i = 0; i < 47; i++) {
      const flipped = cleanCw ^ (1n << BigInt(i));
      const res = bchDecode47(flipped);
      expect(res.data35).toBe(payload);
      expect(res.correctedBitPositions).toEqual([i + 1]);
    }

    // All C(47, 2) = 1,081 double-bit errors
    let pairsChecked = 0;
    for (let i = 0; i < 47; i++) {
      const maskI = 1n << BigInt(i);
      for (let j = i + 1; j < 47; j++) {
        const flipped = cleanCw ^ maskI ^ (1n << BigInt(j));
        const res = bchDecode47(flipped);
        expect(res.data35).toBe(payload);
        expect(res.correctedBitPositions).toEqual([i + 1, j + 1]);
        pairsChecked++;
      }
    }
    expect(pairsChecked).toBe(1081);

    // End-to-end wavelength round-trip with 2 flipped bits inside the 47-bit interior
    const nm = packSqueezedHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, payload, 2);
    const corruptedNm = pack51BitsToWavelength(
      unpackWavelengthTo51Bits(nm) ^ (1n << 3n) ^ (1n << 39n),
    );
    const unpacked = unpackSqueezedHubWavelength(corruptedNm, 2);
    expect(unpacked.laneId).toBe(HUB_LANE_IDS.P2P_FILE_SHARING);
    expect(unpacked.payload).toBe(payload);
    expect(unpacked.correctedBits).toBe(2);
    expect(unpacked.correctedBitPositions).toEqual([4, 40]);
  });

  it("fails closed on reserved lanes, invalid r, out-of-range payloads, and uncorrectable multi-bit syndromes", () => {
    // Reserved lanes 6..14
    for (let lane = 6; lane <= 14; lane++) {
      expect(() => packSqueezedHubWavelength(lane as HubActiveLaneId, 1n, 2)).toThrow(SpectralGapV2Error);
      const forgedNm = pack51BitsToWavelength(BigInt(lane) << 47n);
      expect(() => unpackSqueezedHubWavelength(forgedNm, 0)).toThrow(SpectralGapV2Error);
      expect(() => unpackSqueezedHubWavelength(forgedNm, 2)).toThrow(SpectralGapV2Error);
    }

    // Invalid squeezing levels
    for (const badR of [-1, 3, 1.5, Number.NaN]) {
      expect(() => getQ51SqueezingDescriptor(badR)).toThrow(SpectralGapV2Error);
      expect(() => packSqueezedHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 1n, badR as Q51SqueezingLevel)).toThrow(
        SpectralGapV2Error,
      );
    }

    // Payload bit-width overflow per profile
    expect(() => packSqueezedHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 1n << 47n, 0)).toThrow(SpectralGapV2Error);
    expect(() => packSqueezedHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 1n << 41n, 1)).toThrow(SpectralGapV2Error);
    expect(() => packSqueezedHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 1n << 35n, 2)).toThrow(SpectralGapV2Error);
    expect(() => packSqueezedHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, -1n, 2)).toThrow(SpectralGapV2Error);

    // Uncorrectable 3-bit error in BCH(47,35,t=2) must fail closed
    const cw = bchEncode35(0x123456789n);
    let foundUncorrectable = false;
    for (let k = 2; k < 47; k++) {
      const tripleFlip = cw ^ (1n << 0n) ^ (1n << 1n) ^ (1n << BigInt(k));
      try {
        bchDecode47(tripleFlip);
      } catch (err) {
        expect(err).toBeInstanceOf(SpectralGapV2Error);
        foundUncorrectable = true;
        break;
      }
    }
    expect(foundUncorrectable).toBe(true);
  });
});

describe("WLS_Q51_TWO_MODE_MIX/1 — Invertible two-mode Boolean mixing (#39)", () => {
  it("is a strict det = 1 bijection over GF(2)^51 with zero bit loss across all rotations 1..50", () => {
    const testPairs: readonly [bigint, bigint][] = [
      [0n, 0n],
      [0n, SPECTRAL_GAP_MAX_51BIT_VALUE],
      [SPECTRAL_GAP_MAX_51BIT_VALUE, 0n],
      [SPECTRAL_GAP_MAX_51BIT_VALUE, SPECTRAL_GAP_MAX_51BIT_VALUE],
      [0x123456789abcden & SPECTRAL_GAP_MAX_51BIT_VALUE, 0x0fedcba9876543n & SPECTRAL_GAP_MAX_51BIT_VALUE],
      [1n, 1n << 50n],
    ];

    for (let rot = 1; rot <= 50; rot++) {
      for (const [a51, b51] of testPairs) {
        const { u51, v51 } = mixTwoModeQ51Word(a51, b51, rot);
        expect(u51 >= 0n && u51 <= SPECTRAL_GAP_MAX_51BIT_VALUE).toBe(true);
        expect(v51 >= 0n && v51 <= SPECTRAL_GAP_MAX_51BIT_VALUE).toBe(true);
        const rec = unmixTwoModeQ51Word(u51, v51, rot);
        expect(rec.a51).toBe(a51);
        expect(rec.b51).toBe(b51);
      }
    }

    // Exact IEEE-754 binary64 wavelength round-trip + cross-mode diffusion
    const nmA = pack51BitsToWavelength(0x1a2b3c4d5e6f7n);
    const nmB = pack51BitsToWavelength(0x76543210fedcbn);
    const mixed = mixTwoModeWavelengthPair(nmA, nmB);
    const unmixed = unmixTwoModeWavelengthPair(mixed.uNm, mixed.vNm);
    expect(Object.is(unmixed.aNm, nmA)).toBe(true);
    expect(Object.is(unmixed.bNm, nmB)).toBe(true);

    // Flipping 1 bit in nmA changes both uNm and vNm
    const nmAFlipped = pack51BitsToWavelength(unpackWavelengthTo51Bits(nmA) ^ 1n);
    const mixedFlipped = mixTwoModeWavelengthPair(nmAFlipped, nmB);
    expect(mixedFlipped.uNm).not.toBe(mixed.uNm);
    expect(mixedFlipped.vNm).not.toBe(mixed.vNm);
  });

  it("round-trips wavelength streams and survives a 2*parity contiguous burst erasure across coupled frames", () => {
    const frameA = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "Chunk-Alpha-0001", "private");
    const frameB = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "Chunk-Bravo-0002", "private");

    // Raw Q51 stream mix / unmix round-trip
    const rawMixed = mixTwoModeWavelengthStreams(frameA.wavelengths, frameB.wavelengths);
    expect(rawMixed.profile).toBe(TWO_MODE_MIX_PROFILE);
    expect(rawMixed.interleaved.length).toBe(frameA.length * 2);
    const deint = deinterleaveTwoModeWavelengths(rawMixed.interleaved);
    const rawUnmixed = unmixTwoModeWavelengthStreams(
      deint.streamU as number[],
      deint.streamV as number[],
    );
    for (let i = 0; i < frameA.length; i++) {
      expect(Object.is(rawUnmixed.streamA[i], frameA.wavelengths[i])).toBe(true);
      expect(Object.is(rawUnmixed.streamB[i], frameB.wavelengths[i])).toBe(true);
    }

    // Burst-protected pair with parityCount = 3:
    // A contiguous 6-symbol wire wipeout would destroy an unmixed chunk (6 > 3),
    // but two-mode interleaving splits it into 3 erasures in U and 3 in V -> 100% recovery!
    const parityCount = 3;
    const paired = encodeTwoModeBurstProtectedFrames(frameA, frameB, parityCount);
    const damaged: (number | null)[] = Array.from(paired.interleavedWavelengths);
    for (let i = 4; i < 4 + parityCount * 2; i++) {
      damaged[i] = null;
    }

    const recovered = decodeTwoModeBurstProtectedFrames({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      dataLength: paired.dataLength,
      parityCount,
      interleavedWavelengths: damaged,
    });
    expect(recovered.correctedErasures).toBe(parityCount * 2);
    expect(recovered.correctedSymbolErrors).toBe(0);
    expect(equalLaneFrames(recovered.frameA, frameA)).toBe(true);
    expect(equalLaneFrames(recovered.frameB, frameB)).toBe(true);
    expect(decodeLaneTextFrame(recovered.frameA, HUB_LANE_IDS.P2P_FILE_SHARING).text).toBe("Chunk-Alpha-0001");
    expect(decodeLaneTextFrame(recovered.frameB, HUB_LANE_IDS.P2P_FILE_SHARING).text).toBe("Chunk-Bravo-0002");

    // 2*parity + 1 contiguous erasures -> one mode has parity + 1 -> fails closed!
    const overBurst = [...damaged];
    overBurst[4 + parityCount * 2] = null;
    expect(() =>
      decodeTwoModeBurstProtectedFrames({
        laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
        dataLength: paired.dataLength,
        parityCount,
        interleavedWavelengths: overBurst,
      }),
    ).toThrow(SpectralResilienceError);
  });

  it("recovers adjacent unequal-length P2P binary chunks across a contiguous burst erasure with zero byte loss", () => {
    const chunkA = new Uint8Array(257);
    const chunkB = new Uint8Array(193);
    for (let i = 0; i < chunkA.length; i++) chunkA[i] = (i * 37 + 11) & 0xff;
    for (let i = 0; i < chunkB.length; i++) chunkB[i] = (i * 73 + 5) & 0xff;

    const paritySymbols = 4;
    const encoded = encodeP2PTwoModeChunkPair({
      kind: 0,
      chunkIndexA: 10,
      chunkA,
      chunkIndexB: 11,
      chunkB,
      paritySymbols,
    });

    const damaged: (number | null)[] = Array.from(encoded.interleavedWavelengths);
    for (let i = 10; i < 10 + paritySymbols * 2; i++) {
      damaged[i] = null;
    }

    const decoded = decodeP2PTwoModeChunkPair({
      ...encoded,
      interleavedWavelengths: damaged,
    });
    expect(decoded.correctedErasures).toBe(paritySymbols * 2);
    expect(decoded.chunkA).toEqual(chunkA);
    expect(decoded.chunkB).toEqual(chunkB);
  });

  it("fails closed on invalid rotations, mismatched lanes/lengths, and odd interleaved sequences", () => {
    expect(() => mixTwoModeQ51Word(1n, 2n, 0)).toThrow(SpectralResilienceError);
    expect(() => mixTwoModeQ51Word(1n, 2n, 51)).toThrow(SpectralResilienceError);
    expect(() => mixTwoModeQ51Word(-1n, 2n)).toThrow(SpectralResilienceError);
    expect(() => mixTwoModeQ51Word(1n, SPECTRAL_GAP_MAX_51BIT_VALUE + 1n)).toThrow(SpectralResilienceError);
    expect(() => deinterleaveTwoModeWavelengths([400, 405, 410])).toThrow(SpectralResilienceError);

    const dmFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "ABCD", "private");
    const p2pFrame = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "ABCD", "private");
    const shortP2p = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "AB", "private");
    expect(() => encodeTwoModeBurstProtectedFrames(dmFrame as never, p2pFrame as never, 2)).toThrow(
      SpectralResilienceError,
    );
    expect(() => encodeTwoModeBurstProtectedFrames(p2pFrame, shortP2p, 2)).toThrow(SpectralResilienceError);
  });
});

describe("WLS-CORE-GAP/1 squeezing & two-mode builtins + P2P profile negotiation", () => {
  it("executes pure-WLS squeezing and two-mode mixing builtins and rejects reserved lanes at compile time", () => {
    const src = [
      "WLS-CORE-GAP/1",
      "channel info2 := spectral_gap.squeezing_info(2)",
      "channel w0 := spectral_gap.pack_squeezed(2, 12345678901, 0)",
      "channel u0 := spectral_gap.unpack_squeezed(w0, 0)",
      "channel w2 := spectral_gap.pack_squeezed(2, 987654321, 2)",
      "channel u2 := spectral_gap.unpack_squeezed(w2, 2)",
      "channel mixed := spectral_gap.two_mode_mix(w0, w2)",
      "channel unmixed := spectral_gap.two_mode_unmix(mixed.uNm, mixed.vNm)",
      "collapse { info2: info2, u0: u0, u2: u2, unmixed: unmixed }",
    ].join("\n");

    const prog = compileWlsSpectralGap(src);
    const { vm } = runWlsSpectralGap(prog);
    expect(vm.error).toBeNull();
    const res = vm.result as Record<string, Record<string, unknown>>;

    expect(res.info2.payloadBits).toBe(35);
    expect(res.info2.parityBits).toBe(12);
    expect(res.info2.correctableBits).toBe(2);
    expect(res.u0.payload).toBe(12345678901);
    expect(res.u0.r).toBe(0);
    expect(res.u2.payload).toBe(987654321);
    expect(res.u2.r).toBe(2);
    expect(res.unmixed.aNm).toBe(res.u0.nm);
    expect(res.unmixed.bNm).toBe(res.u2.nm);

    // Static compile-time lane checker rejects reserved lane 6 before VM execution
    const badSrc = [
      "WLS-CORE-GAP/1",
      "channel bad := spectral_gap.pack_squeezed(6, 42, 2)",
      "collapse bad",
    ].join("\n");
    expect(() => compileWlsSpectralGap(badSrc)).toThrow(SpectralLaneTypeError);
  });

  it("negotiates opt-in squeezing and two-mode mixing while preserving frozen 16 KiB and r = 1 fallback for older peers", () => {
    const modernOffer = {
      adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
      supportedSqueezingProfiles: [0, 1, 2],
      twoModeMixing: true,
    };

    // Older peer without adaptiveFec -> frozen 16 KiB chunk and r = 1 fallback
    const legacyFallback = negotiateP2PResilienceProfile(modernOffer, {});
    expect(legacyFallback.adaptiveFec).toBe(false);
    expect(legacyFallback.fallbackToLegacy16KiB).toBe(true);
    expect(legacyFallback.squeezingLevel).toBe(1);
    expect(legacyFallback.supportedSqueezingProfiles).toEqual([1]);
    expect(legacyFallback.twoModeMixing).toBe(false);

    // Peer with adaptiveFec v1 only (no squeezing/two-mode advertisement) -> r = 1 only, no two-mode mixing
    const v1Peer = negotiateP2PResilienceProfile(modernOffer, { adaptiveFec: P2P_ADAPTIVE_FEC_VERSION });
    expect(v1Peer.adaptiveFec).toBe(true);
    expect(v1Peer.fallbackToLegacy16KiB).toBe(false);
    expect(v1Peer.supportedSqueezingProfiles).toEqual([1]);
    expect(v1Peer.twoModeMixing).toBe(false);

    // Both peers opt in -> full r = 0, 1, 2 + two-mode mixing
    const bothModern = negotiateP2PResilienceProfile(modernOffer, modernOffer);
    expect(bothModern.adaptiveFec).toBe(true);
    expect(bothModern.supportedSqueezingProfiles).toEqual([0, 1, 2]);
    expect(bothModern.twoModeMixing).toBe(true);

    // Telemetry-driven profile selection respects negotiated set and falls back cleanly to r = 1
    const cleanLan = { rttMs: 6, packetLossRatio: 0, jitterMs: 1, bufferedAmountBytes: 0, relayUsed: false, sampledAtMs: 1 };
    const nominalWifi = { rttMs: 135, packetLossRatio: 0.045, jitterMs: 22, bufferedAmountBytes: 128 * 1024, relayUsed: true, sampledAtMs: 2 };
    const degradedLink = { rttMs: 420, packetLossRatio: 0.14, jitterMs: 75, bufferedAmountBytes: 512 * 1024, relayUsed: true, sampledAtMs: 3 };

    expect(recommendSqueezingLevelForTelemetry(cleanLan, bothModern.supportedSqueezingProfiles)).toBe(0);
    expect(recommendSqueezingLevelForTelemetry(nominalWifi, bothModern.supportedSqueezingProfiles)).toBe(1);
    expect(recommendSqueezingLevelForTelemetry(degradedLink, bothModern.supportedSqueezingProfiles)).toBe(2);

    // When peer only negotiated [1], always stays at r = 1
    expect(recommendSqueezingLevelForTelemetry(cleanLan, v1Peer.supportedSqueezingProfiles)).toBe(1);
    expect(recommendSqueezingLevelForTelemetry(degradedLink, v1Peer.supportedSqueezingProfiles)).toBe(1);
  });
});
