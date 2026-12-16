// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { describe, expect, it } from "vitest";
import {
  SPECTRAL_GAP_BINS,
  SPECTRAL_GAP_MAX_51BIT_VALUE,
  SPECTRAL_GAP_MAX_GAP_VALUE,
  pack51BitsToWavelength,
  unpackWavelengthTo51Bits,
} from "@shared/wls-spectral-gap";
import {
  HUB_LANE_IDS,
  HUB_LANES,
  SPECTRAL_GAP_V2_PROFILE,
  hammingEncode41,
  packHubWavelength,
} from "@shared/wls-spectral-gap-v2";
import {
  SPECTRAL_GAP_MERKLE_PROFILE,
  SpectralGapFrameError,
  asLaneWavelength,
  asSpectralGapValue,
  assertLaneFrame,
  compareLaneFrames,
  compareSpectralGapValues,
  computeLaneFrameAnchor,
  computeSpectralMerkleAnchor,
  computeWavelengthSequenceMerkleRoot,
  concatLaneFrames,
  createLaneFrame,
  decodeKeyControlFrame,
  decodeLaneTextFrame,
  encodeKeyControlFrame,
  encodeLaneTextFrame,
  equalLaneFrames,
  fromFloat64Array,
  fromWavelengthArray,
  isAnyLaneFrame,
  isLaneFrame,
  isLaneWavelength,
  isSpectralGapValue,
  pack51BitsToSpectralGapValue,
  packFramesToBuffer,
  packLaneWavelength,
  packSpectralGapValue,
  sliceLaneFrame,
  unpackFramesFromBuffer,
  unpackLaneFrame,
  unpackLaneFrameFromBuffer,
  unpackLaneWavelength,
  unpackSpectralGapValue,
  unpackSpectralGapValueTo51Bits,
  verifySpectralMerkleProof,
  type LaneFrame,
  type LaneWavelength,
  type SpectralGapValue,
} from "@shared/wls-spectral-gap-frames";

describe("WLS_SPECTRAL_GAP_FRAMES/1 — branded primitives & round-trip bijection", () => {
  it("round-trips SpectralGapValue across all 128 CE bins and boundary 44-bit / 51-bit values", () => {
    const probes = [0n, 1n, 0x10ffffn, 1n << 32n, SPECTRAL_GAP_MAX_GAP_VALUE - 1n, SPECTRAL_GAP_MAX_GAP_VALUE];
    for (let bin = 0; bin < SPECTRAL_GAP_BINS; bin++) {
      for (const gapValue of probes) {
        const val = packSpectralGapValue(bin, gapValue);
        expect(isSpectralGapValue(val)).toBe(true);
        expect(asSpectralGapValue(val)).toBe(val);
        const unpacked = unpackSpectralGapValue(val);
        expect(unpacked.bin).toBe(bin);
        expect(unpacked.gapValue).toBe(gapValue);
      }
    }

    const bigValues = [0n, 1n, 0x123456789abcden & SPECTRAL_GAP_MAX_51BIT_VALUE, SPECTRAL_GAP_MAX_51BIT_VALUE];
    for (const v of bigValues) {
      const val = pack51BitsToSpectralGapValue(v);
      expect(unpackSpectralGapValueTo51Bits(val)).toBe(v);
    }
  });

  it("fails closed on off-grid, out-of-range, or non-finite wavelengths", () => {
    const badValues = [NaN, Infinity, -Infinity, 379.999, 780, 380 + 2.5, 380 + 2 ** -44];
    for (const bad of badValues) {
      expect(isSpectralGapValue(bad)).toBe(false);
      expect(() => asSpectralGapValue(bad)).toThrow(SpectralGapFrameError);
      try {
        asSpectralGapValue(bad);
      } catch (err) {
        expect((err as SpectralGapFrameError).code).toBe("OFF_GRID_WAVELENGTH");
      }
    }
    expect(isSpectralGapValue("380")).toBe(false);
    expect(isSpectralGapValue(null)).toBe(false);
  });

  it("round-trips LaneWavelength<L> and LaneFrame<L> across every active Hub lane", () => {
    const payloads = [0n, 1n, 0x15555555555n, 0x1ffffffffffn];
    for (const lane of HUB_LANES) {
      for (const data41 of payloads) {
        const nm = packLaneWavelength(lane.id, data41);
        expect(isLaneWavelength(nm, lane.id)).toBe(true);
        const checked = asLaneWavelength(nm, lane.id);
        const unpacked = unpackLaneWavelength(checked, lane.id);
        expect(unpacked.laneId).toBe(lane.id);
        expect(unpacked.data41).toBe(data41);
        expect(unpacked.correctedBitPosition).toBeNull();
      }

      const frame = createLaneFrame(lane.id, payloads);
      expect(frame.profile).toBe(SPECTRAL_GAP_V2_PROFILE);
      expect(frame.laneId).toBe(lane.id);
      expect(frame.wavelengths).toBeInstanceOf(Float64Array);
      expect(frame.length).toBe(payloads.length);
      expect(frame.byteLength).toBe(payloads.length * Float64Array.BYTES_PER_ELEMENT);
      expect(isLaneFrame(frame, lane.id)).toBe(true);

      const unpackedFrame = unpackLaneFrame(frame, lane.id);
      expect(unpackedFrame.laneId).toBe(lane.id);
      expect(unpackedFrame.data41).toEqual(payloads);
      expect(unpackedFrame.correctedErrors).toBe(0);
    }
  });

  it("round-trips text frames and 7-wavelength key-control frames with Hamming single-bit recovery", () => {
    const text = "Kia ora Te Rata · Ψ(52,3,V) 🌊";
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, text, "private");
    expect(frame.laneId).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(frame.wavelengths).toBeInstanceOf(Float64Array);

    const decoded = decodeLaneTextFrame(frame, HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(decoded.text).toBe(text);
    expect(decoded.visibility).toBe("private");
    expect(decoded.correctedErrors).toBe(0);

    // Flip 1 bit inside wavelength #2's Hamming codeword and confirm zero-copy recovery
    const noisyBuf = new Float64Array(frame.wavelengths);
    noisyBuf[2] = pack51BitsToWavelength(unpackWavelengthTo51Bits(noisyBuf[2]) ^ (1n << 9n));
    const noisyFrame = fromFloat64Array(HUB_LANE_IDS.DIRECT_MESSAGING, noisyBuf);
    expect(noisyFrame.correctedErrors).toBe(1);
    const recovered = decodeLaneTextFrame(noisyFrame, HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(recovered.text).toBe(text);
    expect(recovered.correctedErrors).toBe(1);

    // Key-control frame (Lane 0)
    const fp = "a3f90b12c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f";
    const keyFrame = encodeKeyControlFrame(fp);
    expect(keyFrame.laneId).toBe(HUB_LANE_IDS.KEY_CONTROL);
    expect(keyFrame.length).toBe(7);
    expect(decodeKeyControlFrame(keyFrame).fingerprintHex).toBe(fp);
  });
});

describe("WLS_SPECTRAL_GAP_FRAMES/1 — compile-time & runtime lane isolation", () => {
  it("enforces compile-time brand & lane separation via TypeScript types", () => {
    const msgFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "hello");
    const finFrame = encodeLaneTextFrame(HUB_LANE_IDS.FINANCIAL_RECEIPT, "receipt:1");
    const msgNm = packLaneWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 7n);

    // Compile-time checks (verified by tsc):
    // @ts-expect-error raw number is not assignable to SpectralGapValue
    const _rawNotGap: SpectralGapValue = 500;
    // @ts-expect-error DIRECT_MESSAGING wavelength is not assignable to FINANCIAL_RECEIPT wavelength
    const _wrongWavelength: LaneWavelength<typeof HUB_LANE_IDS.FINANCIAL_RECEIPT> = msgNm;
    // @ts-expect-error DIRECT_MESSAGING frame is not assignable to FINANCIAL_RECEIPT frame
    const _wrongFrame: LaneFrame<typeof HUB_LANE_IDS.FINANCIAL_RECEIPT> = msgFrame;

    expect(_rawNotGap).toBe(500);
    expect(_wrongWavelength).toBe(msgNm);
    expect(_wrongFrame).toBe(msgFrame);
    expect(finFrame.laneId).toBe(HUB_LANE_IDS.FINANCIAL_RECEIPT);
  });

  it("fails closed at runtime on cross-lane mixups, reserved lanes, forged objects, and in-place tampering", () => {
    const msgFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Send 5000 sats");
    const finFrame = encodeLaneTextFrame(HUB_LANE_IDS.FINANCIAL_RECEIPT, "receipt:abc");

    expect(isLaneFrame(msgFrame, HUB_LANE_IDS.DIRECT_MESSAGING)).toBe(true);
    expect(isLaneFrame(msgFrame, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toBe(false);

    // Cross-lane assertion & decode must throw LANE_MISMATCH even after unsafe casts
    expect(() => assertLaneFrame(msgFrame, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toThrow(SpectralGapFrameError);
    expect(() =>
      decodeLaneTextFrame(
        msgFrame as unknown as LaneFrame<typeof HUB_LANE_IDS.FINANCIAL_RECEIPT>,
        HUB_LANE_IDS.FINANCIAL_RECEIPT,
      ),
    ).toThrow(SpectralGapFrameError);
    expect(() =>
      decodeKeyControlFrame(msgFrame as unknown as LaneFrame<typeof HUB_LANE_IDS.KEY_CONTROL>),
    ).toThrow(SpectralGapFrameError);
    expect(() =>
      compareLaneFrames(msgFrame, finFrame as unknown as LaneFrame<typeof HUB_LANE_IDS.DIRECT_MESSAGING>),
    ).toThrow(SpectralGapFrameError);

    // Reserved lanes 6..14 fail closed
    for (let reserved = 6; reserved <= 14; reserved++) {
      expect(() => createLaneFrame(reserved as never, [1n])).toThrow(SpectralGapFrameError);
      const forgedNm = pack51BitsToWavelength((BigInt(reserved) << 47n) | hammingEncode41(1n));
      expect(() => fromWavelengthArray(HUB_LANE_IDS.DIRECT_MESSAGING, [forgedNm])).toThrow(SpectralGapFrameError);
    }

    // Forged plain object cannot spoof a LaneFrame
    const forgedObj = {
      profile: SPECTRAL_GAP_V2_PROFILE,
      laneId: HUB_LANE_IDS.FINANCIAL_RECEIPT,
      lane: finFrame.lane,
      wavelengths: finFrame.wavelengths,
      length: finFrame.length,
      byteOffset: finFrame.byteOffset,
      byteLength: finFrame.byteLength,
      correctedErrors: 0,
    };
    expect(isAnyLaneFrame(forgedObj)).toBe(false);
    expect(isLaneFrame(forgedObj, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toBe(false);
    expect(() => assertLaneFrame(forgedObj, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toThrow(SpectralGapFrameError);

    // In-place Float64Array mutation to another lane or off-grid value fails closed immediately
    const mutableBuf = new Float64Array([
      packHubWavelength(HUB_LANE_IDS.WAVE_VAULT, 10n),
      packHubWavelength(HUB_LANE_IDS.WAVE_VAULT, 20n),
    ]);
    const vaultFrame = fromFloat64Array(HUB_LANE_IDS.WAVE_VAULT, mutableBuf);
    mutableBuf[1] = packHubWavelength(HUB_LANE_IDS.FINANCIAL_RECEIPT, 20n);
    expect(isLaneFrame(vaultFrame, HUB_LANE_IDS.WAVE_VAULT)).toBe(false);
    expect(() => assertLaneFrame(vaultFrame, HUB_LANE_IDS.WAVE_VAULT)).toThrow(SpectralGapFrameError);
    expect(() => computeLaneFrameAnchor(vaultFrame)).toThrow(SpectralGapFrameError);
  });
});

describe("WLS_SPECTRAL_GAP_FRAMES/1 — zero-copy Float64Array slicing, buffers & ordering", () => {
  it("wraps and slices Float64Array buffers with zero copies sharing the exact ArrayBuffer", () => {
    const raw = new Float64Array([
      packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 100n),
      packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 200n),
      packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 300n),
      packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 400n),
    ]);

    const frame = fromFloat64Array(HUB_LANE_IDS.P2P_FILE_SHARING, raw);
    expect(frame.wavelengths).toBe(raw);
    expect(frame.wavelengths.buffer).toBe(raw.buffer);
    expect(frame.byteOffset).toBe(0);

    const sliced = sliceLaneFrame(frame, 1, 3);
    expect(sliced.wavelengths.buffer).toBe(raw.buffer);
    expect(sliced.byteOffset).toBe(1 * Float64Array.BYTES_PER_ELEMENT);
    expect(sliced.byteLength).toBe(2 * Float64Array.BYTES_PER_ELEMENT);
    expect(sliced.length).toBe(2);
    expect(unpackLaneFrame(sliced, HUB_LANE_IDS.P2P_FILE_SHARING).data41).toEqual([200n, 300n]);

    // Invalid slice bounds fail closed
    expect(() => sliceLaneFrame(frame, -1, 2)).toThrow(SpectralGapFrameError);
    expect(() => sliceLaneFrame(frame, 2, 2)).toThrow(SpectralGapFrameError);
    expect(() => sliceLaneFrame(frame, 0, 5)).toThrow(SpectralGapFrameError);
    expect(() => sliceLaneFrame(frame, 0.5, 2)).toThrow(SpectralGapFrameError);
  });

  it("packs and unpacks multi-lane frames into a contiguous ArrayBuffer with zero-copy views", () => {
    const f0 = encodeKeyControlFrame("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    const f1 = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Kia ora");
    const f2 = encodeLaneTextFrame(HUB_LANE_IDS.FINANCIAL_RECEIPT, "wlsproof:tx-1");

    const packed = packFramesToBuffer([f0, f1, f2]);
    expect(packed).toBeInstanceOf(ArrayBuffer);

    const unpacked = unpackFramesFromBuffer(packed);
    expect(unpacked).toHaveLength(3);

    // Every unpacked frame is a zero-copy view directly over `packed`
    for (const u of unpacked) {
      expect(u.wavelengths.buffer).toBe(packed);
    }
    expect(unpacked[0].laneId).toBe(HUB_LANE_IDS.KEY_CONTROL);
    expect(unpacked[1].laneId).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(unpacked[2].laneId).toBe(HUB_LANE_IDS.FINANCIAL_RECEIPT);

    const finView = unpackLaneFrameFromBuffer(packed, 2, HUB_LANE_IDS.FINANCIAL_RECEIPT);
    expect(finView.wavelengths.buffer).toBe(packed);
    expect(decodeLaneTextFrame(finView, HUB_LANE_IDS.FINANCIAL_RECEIPT).text).toBe("wlsproof:tx-1");

    // Requesting wrong lane from buffer fails closed
    expect(() => unpackLaneFrameFromBuffer(packed, 1, HUB_LANE_IDS.FINANCIAL_RECEIPT)).toThrow(SpectralGapFrameError);

    // Corrupted magic or truncated buffer fails closed
    const badMagic = packed.slice(0);
    new Uint8Array(badMagic)[0] = 0x00;
    expect(() => unpackFramesFromBuffer(badMagic)).toThrow(SpectralGapFrameError);
    expect(() => unpackFramesFromBuffer(packed.slice(0, packed.byteLength - 4))).toThrow(SpectralGapFrameError);
  });

  it("supports same-lane concatenation and strictly order-preserving comparisons", () => {
    const coords = [0n, 1n, (1n << 44n) - 1n, 1n << 44n, (127n << 44n) | 5n, SPECTRAL_GAP_MAX_51BIT_VALUE];
    const vals = coords.map(pack51BitsToSpectralGapValue);
    for (let i = 0; i < vals.length - 1; i++) {
      expect(compareSpectralGapValues(vals[i], vals[i + 1])).toBe(-1);
      expect(compareSpectralGapValues(vals[i + 1], vals[i])).toBe(1);
      expect(compareSpectralGapValues(vals[i], vals[i])).toBe(0);
    }

    const a = createLaneFrame(HUB_LANE_IDS.WAVE_VAULT, [10n]);
    const b = createLaneFrame(HUB_LANE_IDS.WAVE_VAULT, [20n]);
    const ab = concatLaneFrames(HUB_LANE_IDS.WAVE_VAULT, [a, b]);
    expect(ab.length).toBe(2);
    expect(equalLaneFrames(ab, createLaneFrame(HUB_LANE_IDS.WAVE_VAULT, [10n, 20n]))).toBe(true);
    expect(compareLaneFrames(a, ab)).toBe(-1);
  });
});

describe("WLS_SPECTRAL_GAP_FRAMES/1 — deterministic SHA-256 Merkle spectral anchors", () => {
  it("produces deterministic SHA-256 anchors sensitive to lane, order, and 1-bit changes", () => {
    const f1 = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "anchor-test");
    const f1Clone = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "anchor-test");
    const f1DiffLane = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "anchor-test");

    const a1 = computeLaneFrameAnchor(f1);
    const a1Clone = computeLaneFrameAnchor(f1Clone);
    const aDiffLane = computeLaneFrameAnchor(f1DiffLane);

    expect(a1).toMatch(/^[0-9a-f]{64}$/);
    expect(a1).toBe(a1Clone);
    expect(a1).not.toBe(aDiffLane);

    // 1-bit change in a single wavelength alters the anchor
    const flipped = new Float64Array(f1.wavelengths);
    flipped[0] = pack51BitsToWavelength(unpackWavelengthTo51Bits(flipped[0]) ^ 1n);
    const f1Flipped = fromFloat64Array(HUB_LANE_IDS.DIRECT_MESSAGING, flipped);
    expect(computeLaneFrameAnchor(f1Flipped)).not.toBe(a1);
  });

  it("builds and verifies binary Merkle proofs for 1..5 frames and flat wavelength sequences", () => {
    const allFrames = [
      encodeKeyControlFrame("1111111111111111111111111111111111111111111111111111111111111111"),
      encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "msg-1"),
      encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "file-offer"),
      encodeLaneTextFrame(HUB_LANE_IDS.WAVE_VAULT, "vault-meta"),
      encodeLaneTextFrame(HUB_LANE_IDS.FINANCIAL_RECEIPT, "receipt-1"),
    ];

    for (let count = 1; count <= allFrames.length; count++) {
      const subset = allFrames.slice(0, count);
      const merkle = computeSpectralMerkleAnchor(subset);
      expect(merkle.profile).toBe(SPECTRAL_GAP_MERKLE_PROFILE);
      expect(merkle.root).toMatch(/^[0-9a-f]{64}$/);
      expect(merkle.leafCount).toBe(count);

      // Deterministic on repeated computation
      expect(computeSpectralMerkleAnchor(subset).root).toBe(merkle.root);

      for (let idx = 0; idx < count; idx++) {
        const proof = merkle.proof(idx);
        expect(verifySpectralMerkleProof(subset[idx], idx, count, proof, merkle.root)).toBe(true);
        // Wrong frame fails verification
        const otherFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "tampered");
        expect(verifySpectralMerkleProof(otherFrame, idx, count, proof, merkle.root)).toBe(false);
        // Wrong root fails verification
        expect(verifySpectralMerkleProof(subset[idx], idx, count, proof, "0".repeat(64))).toBe(false);
      }
    }

    // Order matters for Merkle root
    const rAB = computeSpectralMerkleAnchor([allFrames[1], allFrames[2]]).root;
    const rBA = computeSpectralMerkleAnchor([allFrames[2], allFrames[1]]).root;
    expect(rAB).not.toBe(rBA);

    // Flat wavelength sequence Merkle root
    const seqRoot = computeWavelengthSequenceMerkleRoot(allFrames[1].wavelengths);
    expect(seqRoot).toMatch(/^[0-9a-f]{64}$/);
    expect(computeWavelengthSequenceMerkleRoot(allFrames[1].wavelengths)).toBe(seqRoot);
    expect(() => computeWavelengthSequenceMerkleRoot(new Float64Array([380 + 2.5]))).toThrow(SpectralGapFrameError);
  });
});
