// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "@shared/wls-spectral-gap";
import {
  HUB_LANE_IDS,
  HUB_LANES,
  SPECTRAL_GAP_V2_PROFILE,
  SpectralGapV2Error,
  createWaveHubManifest,
  decodeHubKeyCheck,
  decodeHubTextFrame,
  encodeHubKeyCheck,
  encodeHubTextFrame,
  hammingDecode47,
  hammingEncode41,
  packExtendedLaneWavelength,
  packHubWavelength,
  unpackExtendedLaneWavelength,
  unpackHubWavelength,
} from "@shared/wls-spectral-gap-v2";

describe("WLS_SPECTRAL_GAP/2 Multi-Lane Wave Hub", () => {
  it("packs and unpacks every active lane bit-for-bit across IEEE-754 binary64", () => {
    const samples = [0n, 1n, 0x1ffffffffffn, 0x15555555555n, 0xaaaaaaaaaan];
    for (const lane of HUB_LANES) {
      for (const data41 of samples) {
        const nm = packHubWavelength(lane.id, data41);
        const unpacked = unpackHubWavelength(nm);
        expect(unpacked.profile).toBe(SPECTRAL_GAP_V2_PROFILE);
        expect(unpacked.laneId).toBe(lane.id);
        expect(unpacked.data41).toBe(data41);
        expect(unpacked.correctedBitPosition).toBeNull();
      }
    }
  });

  it("fails closed on reserved lanes 6..14 on both pack and unpack", () => {
    for (let reserved = 6; reserved <= 14; reserved++) {
      expect(() => packHubWavelength(reserved as never, 1n)).toThrow(SpectralGapV2Error);
      const forged = pack51BitsToWavelength((BigInt(reserved) << 47n) | hammingEncode41(42n));
      expect(() => unpackHubWavelength(forged)).toThrow(SpectralGapV2Error);
    }
  });

  it("auto-corrects any single-bit flip inside the 47-bit Hamming codeword", () => {
    const data41 = 0x123456789abn & ((1n << 41n) - 1n);
    const codeword = hammingEncode41(data41);
    for (let bit = 0; bit < 47; bit++) {
      const corrupted = codeword ^ (1n << BigInt(bit));
      const decoded = hammingDecode47(corrupted);
      expect(decoded.data41).toBe(data41);
      expect(decoded.correctedBitPosition).toBe(bit + 1);
    }
  });

  it("enforces strict cross-lane isolation so messaging cannot decode as financial or key control", () => {
    const msg = encodeHubTextFrame({
      laneId: HUB_LANE_IDS.DIRECT_MESSAGING,
      visibility: "private",
      text: "Send 5000 sats",
    });
    expect(msg.laneId).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(msg.visibility).toBe("private");

    const ok = decodeHubTextFrame(msg.wavelengths, HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(ok.text).toBe("Send 5000 sats");
    expect(ok.visibility).toBe("private");

    // Must never decode under Financial Receipt lane or Key Control lane
    expect(() => decodeHubTextFrame(msg.wavelengths, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toThrow(SpectralGapV2Error);
    expect(() => decodeHubKeyCheck(msg.wavelengths.slice(0, 7))).toThrow(SpectralGapV2Error);
  });

  it("preserves private vs public visibility and full Unicode (Māori macrons + emoji) with ECC recovery", () => {
    const text = "Kia ora Te Rata 🔐🌊";
    const pubFrame = encodeHubTextFrame({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      visibility: "public",
      text,
    });
    // Flip 1 bit in the payload of the 3rd wavelength and verify Hamming SEC recovers the exact text
    const packed = unpackWavelengthTo51Bits(pubFrame.wavelengths[2]);
    const flipped = pack51BitsToWavelength(packed ^ (1n << 10n));
    const noisy = [...pubFrame.wavelengths];
    noisy[2] = flipped;

    const decoded = decodeHubTextFrame(noisy, HUB_LANE_IDS.P2P_FILE_SHARING);
    expect(decoded.text).toBe(text);
    expect(decoded.visibility).toBe("public");
    expect(decoded.correctedErrors).toBe(1);
  });

  it("encodes and verifies 256-bit SHA-256 key fingerprints in 7 Lane-0 wavelengths with single-bit typo recovery", () => {
    const fp = "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f";
    const encoded = encodeHubKeyCheck(fp);
    expect(encoded.wavelengths).toHaveLength(7);

    const exact = decodeHubKeyCheck(encoded.wavelengths);
    expect(exact.fingerprintHex).toBe(fp);
    expect(exact.correctedErrors).toBe(0);

    // Flip 1 bit in wavelength #4's Hamming codeword and confirm exact recovery
    const noisy = [...encoded.wavelengths];
    noisy[4] = pack51BitsToWavelength(unpackWavelengthTo51Bits(noisy[4]) ^ (1n << 5n));
    const recovered = decodeHubKeyCheck(noisy);
    expect(recovered.fingerprintHex).toBe(fp);
    expect(recovered.correctedErrors).toBe(1);
  });

  it("supports 4,096 extended sub-lanes under Lane 15 without shrinking Lanes 0..14", () => {
    const nm = packExtendedLaneWavelength(4095, 0x1abcdef5n);
    const decoded = unpackExtendedLaneWavelength(nm);
    expect(decoded.subLaneId).toBe(4095);
    expect(decoded.payload29).toBe(0x1abcdef5n);
    expect(decoded.correctedBitPosition).toBeNull();
    expect(() => packExtendedLaneWavelength(4096, 0n)).toThrow(SpectralGapV2Error);
  });

  it("builds a Wave Hub manifest requiring both wave address and wallet for P2P readiness", () => {
    const ready = createWaveHubManifest({
      waveAddress: "wnsp://Ψ(110,7,V)/lotrxz",
      walletAddress: "NXT-1234-ABCD",
    });
    expect(ready.p2pReady).toBe(true);
    expect(ready.directLanes).toBe(16);
    expect(ready.extendedSubLanes).toBe(4096);
    expect(ready.lanes.every((l) => l.allowAutoExecute === false)).toBe(true);

    const missingWallet = createWaveHubManifest({
      waveAddress: "wnsp://Ψ(110,7,V)/lotrxz",
      walletAddress: null,
    });
    expect(missingWallet.p2pReady).toBe(false);
  });
});
