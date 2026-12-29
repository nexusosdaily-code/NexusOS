// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { sha256 } from "@noble/hashes/sha2.js";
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
  decodeHubWavelengthInto,
  hammingDecode47,
  hammingEncode41,
  packHubWavelength,
  packHubWavelengthFromParts,
  tryDecodeHubWavelengthForLane,
  unpackHubWavelength,
} from "@shared/wls-spectral-gap-v2";
import {
  decodeReedSolomonFrame,
  encodeReedSolomonFrame,
  SpectralResilienceError,
} from "@shared/wls-spectral-resilience";
import { SPECTRAL_GAP_DIRECTIONS } from "@shared/wls-spectral-gap-research-record";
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
import {
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WlsSpectralGapHost,
  compileWlsSpectralGap,
  coreSpectralValueType,
  isLaneFrameHandle,
  runWlsSpectralGap,
} from "@shared/wls-spectral-gap-runtime";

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

describe("WavelengthScript Core Runtime (WLS-CORE-GAP/1) — first-class spectral-gap integration", () => {
  it("recognizes SpectralGapValue and LaneFrame via coreSpectralValueType and executes lane-checked builtins", () => {
    const sampleFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Kia ora");
    const finFrame = encodeLaneTextFrame(HUB_LANE_IDS.FINANCIAL_RECEIPT, "tx:99");
    expect(coreSpectralValueType(null)).toBe("null");
    expect(coreSpectralValueType(true)).toBe("boolean");
    expect(coreSpectralValueType(42)).toBe("number");
    expect(coreSpectralValueType("hi")).toBe("string");
    expect(coreSpectralValueType(packSpectralGapValue(10, 5n))).toBe("spectral_gap");
    expect(coreSpectralValueType(sampleFrame)).toBe("lane_frame");
    expect(coreSpectralValueType([1, 2])).toBe("array");
    expect(coreSpectralValueType({ a: 1 })).toBe("record");

    const host = new WlsSpectralGapHost();
    const h1 = host.registerFrame(sampleFrame);
    const h2 = host.registerFrame(finFrame);
    expect(isLaneFrameHandle(h1)).toBe(true);
    expect(coreSpectralValueType(h1)).toBe("lane_frame");

    const source = `WLS-CORE-GAP/1
      channel coord := spectral_gap.pack(10, 42)
      channel valid := spectral_gap.is_valid(coord)
      channel t_coord := spectral_gap.type(coord)
      channel msg := spectral_gap.encode_text(1, "Kia ora", "private")
      channel t_msg := spectral_gap.type(msg)
      channel decoded := spectral_gap.decode_text(msg, 1)
      channel sub := spectral_gap.slice(msg, 0, 3)
      channel anchor := spectral_gap.anchor(msg)
      channel root := spectral_gap.merkle_root(frames)
      channel cmp := spectral_gap.compare(coord, spectral_gap.pack(10, 43))
      emit msg
      collapse {
        valid: valid,
        t_coord: t_coord,
        t_msg: t_msg,
        decoded: decoded,
        laneId: msg.laneId,
        length: msg.length,
        subLen: sub.length,
        anchor: anchor,
        root: root,
        cmp: cmp
      }
    `;

    const program = compileWlsSpectralGap(source);
    expect(program.profile).toBe(WLS_SPECTRAL_GAP_RUNTIME_PROFILE);
    const { vm } = runWlsSpectralGap(program, {
      host,
      globals: { frames: [h1, h2] },
    });

    expect(vm.error).toBeNull();
    expect(vm.halted).toBe(true);
    const result = vm.result as Record<string, unknown>;
    expect(result.valid).toBe(true);
    expect(result.t_coord).toBe("spectral_gap");
    expect(result.t_msg).toBe("lane_frame");
    expect(result.decoded).toBe("Kia ora");
    expect(result.laneId).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(result.length).toBe(7);
    expect(result.subLen).toBe(3);
    expect(result.anchor).toBe(computeLaneFrameAnchor(sampleFrame));
    expect(result.root).toBe(computeSpectralMerkleAnchor([sampleFrame, finFrame]).root);
    expect(result.cmp).toBe(-1);

    // Emitted output carries the deterministic SHA-256 spectral anchor
    expect(vm.output).toHaveLength(1);
    const emitted = JSON.parse(vm.output[0]) as Record<string, unknown>;
    expect(emitted.laneId).toBe(1);
    expect(emitted.anchor).toBe(computeLaneFrameAnchor(sampleFrame));
  });

  it("preserves zero-copy ArrayBuffer sharing through spectral_gap.slice and supports iterating wavelengths", () => {
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.WAVE_VAULT, "abcdef");
    const sliceRun = runWlsSpectralGap(
      compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse spectral_gap.slice(f, 1, 4)"),
      { frames: { f: frame } },
    );
    expect(sliceRun.vm.error).toBeNull();
    const sliced = sliceRun.resolveFrame(sliceRun.vm.result, HUB_LANE_IDS.WAVE_VAULT);
    expect(isLaneFrame(sliced, HUB_LANE_IDS.WAVE_VAULT)).toBe(true);
    expect(sliced.wavelengths.buffer).toBe(frame.wavelengths.buffer);
    expect(sliced.length).toBe(3);

    const iterRun = runWlsSpectralGap(
      compileWlsSpectralGap(
        "WLS-CORE-GAP/1\nchannel n := 0\nchannel waves := spectral_gap.wavelengths(f)\npropagate over waves {\n n := n + 1\n}\ncollapse n",
      ),
      { frames: { f: frame } },
    );
    expect(iterRun.vm.error).toBeNull();
    expect(iterRun.vm.result).toBe(6);
  });

  it("fails closed in WLS-CORE-GAP/1 on cross-lane decode, reserved lanes, forged handles, shadowing, and oversized frames", () => {
    const crossLaneSrc =
      'WLS-CORE-GAP/1\nchannel msg := spectral_gap.encode_text(1, "Send 5000 sats")\ncollapse spectral_gap.decode_text(msg, 5)';
    // Default strict compilation rejects cross-lane decode before execution
    expect(() => compileWlsSpectralGap(crossLaneSrc)).toThrow(/Cross-lane mismatch/);
    // Explicit opt-out exercises the runtime VM handle guard (defense-in-depth)
    const crossLane = runWlsSpectralGap(compileWlsSpectralGap(crossLaneSrc, { staticLaneCheck: false }));
    expect(crossLane.vm.error).toContain("Cross-lane mismatch");
    expect(crossLane.vm.result).toBeNull();

    // Reserved lane 7 fails closed at compile time by default and at runtime when opting out
    const reservedSrc = 'WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(7, "nope")';
    expect(() => compileWlsSpectralGap(reservedSrc)).toThrow(/reserved/);
    const reserved = runWlsSpectralGap(compileWlsSpectralGap(reservedSrc, { staticLaneCheck: false }));
    expect(reserved.vm.error).toContain("reserved");

    // Frame > 256 wavelengths fails VM safety bound
    const oversized = runWlsSpectralGap(
      compileWlsSpectralGap(`WLS-CORE-GAP/1\ncollapse spectral_gap.encode_text(1, "${"a".repeat(257)}")`),
    );
    expect(oversized.vm.error).toContain("exceeds VM limit");

    // Forged handle descriptor with altered laneId fails closed
    const forged = runWlsSpectralGap(
      compileWlsSpectralGap(
        'WLS-CORE-GAP/1\nchannel msg := spectral_gap.encode_text(1, "hi")\nchannel fake := { __wls_type: msg.__wls_type, handle: msg.handle, profile: msg.profile, laneId: 5, length: msg.length, byteOffset: msg.byteOffset, byteLength: msg.byteLength, anchor: msg.anchor }\ncollapse spectral_gap.decode_text(fake, 5)',
      ),
    );
    expect(forged.vm.error).toContain("Forged LaneFrame descriptor");

    // Host capabilities may not shadow spectral_gap.* builtins
    expect(() =>
      runWlsSpectralGap(compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse 1"), {
        capabilities: { "spectral_gap.decode_text": () => "bypassed" },
      }),
    ).toThrow("conflicts with a WLS-CORE-GAP/1 spectral-gap operation");
  });

  it("executes native WLS_SPECTRAL_PHYSICS/1 builtins inside WLS-CORE-GAP/1 and fails closed on invalid inputs or shadowing", () => {
    const source = `WLS-CORE-GAP/1
      channel coord := spectral_gap.pack(0, 0)
      channel phys := spectral_gap.physics(coord)
      channel ir := spectral_gap.scale_octave(coord, 4)
      channel restored := spectral_gap.unscale_octave(ir.scaledWavelengthNm, 4)
      channel msg := spectral_gap.encode_text(1, "Kia ora", "private")
      channel fphys := spectral_gap.frame_physics(msg)
      collapse {
        bin: phys.bin,
        wavelengthNm: phys.wavelengthNm,
        quantumWeight: phys.discreteQuantumWeight,
        toneRole: phys.russellHarmonic.role,
        scaledNm: ir.scaledWavelengthNm,
        bandLabel: ir.bandLabel,
        exactRoundTrip: restored == coord,
        frameLane: fphys.lane,
        frameWords: fphys.wordCount,
        frameQuantumSum: fphys.exactQuantumSum,
        frameUnitMass: fphys.totalUnitMassNormalized
      }
    `;

    const { vm } = runWlsSpectralGap(compileWlsSpectralGap(source));
    expect(vm.error).toBeNull();
    expect(vm.halted).toBe(true);
    const res = vm.result as Record<string, unknown>;
    expect(res.bin).toBe(0);
    expect(res.wavelengthNm).toBe(380);
    expect(res.quantumWeight).toBe(128);
    expect(res.toneRole).toBe("equilibrium");
    expect(res.scaledNm).toBe(380 * 16);
    expect(res.bandLabel).toBe("infrared");
    expect(res.exactRoundTrip).toBe(true);
    expect(res.frameLane).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(res.frameWords).toBe(7);
    expect(typeof res.frameQuantumSum).toBe("number");
    expect(res.frameQuantumSum as number).toBeGreaterThan(0);
    expect(res.frameUnitMass as number).toBeGreaterThan(0);

    // Guard-band wavelength (382.5 nm sits outside [380, 382)) fails closed in spectral_gap.physics
    const offGrid = runWlsSpectralGap(
      compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse spectral_gap.physics(382.5)"),
    );
    expect(offGrid.vm.error).toContain("exact 44-bit spectral-gap grid point");

    // Out-of-range octave delta fails closed in spectral_gap.scale_octave
    const badOctave = runWlsSpectralGap(
      compileWlsSpectralGap("WLS-CORE-GAP/1\nchannel c := spectral_gap.pack(0, 0)\ncollapse spectral_gap.scale_octave(c, 99)"),
    );
    expect(badOctave.vm.error).toContain("octaveDelta");

    // Host capabilities may not shadow spectral_gap.physics
    expect(() =>
      runWlsSpectralGap(compileWlsSpectralGap("WLS-CORE-GAP/1\ncollapse 1"), {
        capabilities: { "spectral_gap.physics": () => "shadowed" },
      }),
    ).toThrow("conflicts with a WLS-CORE-GAP/1 spectral-gap operation");
  });
});

// ── Independent Reference Helpers for Bit-Exact Equivalence Verification ──

const REF_PARITY_POSITIONS = [1, 2, 4, 8, 16, 32] as const;
const REF_DATA_POSITIONS: number[] = [];
for (let pos = 1; pos <= 47; pos++) {
  if (!(REF_PARITY_POSITIONS as readonly number[]).includes(pos)) {
    REF_DATA_POSITIONS.push(pos);
  }
}

function refHammingEncode41(data41: bigint): bigint {
  let cw = 0n;
  for (let i = 0; i < REF_DATA_POSITIONS.length; i++) {
    if ((data41 >> BigInt(i)) & 1n) cw |= 1n << BigInt(REF_DATA_POSITIONS[i] - 1);
  }
  for (const p of REF_PARITY_POSITIONS) {
    let parity = 0n;
    for (let pos = 1; pos <= 47; pos++) {
      if ((pos & p) !== 0 && ((cw >> BigInt(pos - 1)) & 1n) !== 0n) parity ^= 1n;
    }
    if (parity) cw |= 1n << BigInt(p - 1);
  }
  return cw;
}

const REF_GF_TOP = 1n << 41n;
const REF_GF_POLY = REF_GF_TOP | (1n << 3n) | 1n; // x^41 + x^3 + 1

function refGfMul(a: bigint, b: bigint): bigint {
  let x = a;
  let y = b;
  let res = 0n;
  while (y !== 0n) {
    if ((y & 1n) !== 0n) res ^= x;
    x <<= 1n;
    if ((x & REF_GF_TOP) !== 0n) x ^= REF_GF_POLY;
    y >>= 1n;
  }
  return res;
}

function refRsComputeParity(data: readonly bigint[], parityCount: number): bigint[] {
  let gen: bigint[] = [1n];
  let root = 1n;
  for (let j = 0; j < parityCount; j++) {
    const next = new Array<bigint>(gen.length + 1).fill(0n);
    for (let i = 0; i < gen.length; i++) {
      next[i] ^= gen[i];
      next[i + 1] ^= refGfMul(gen[i], root);
    }
    gen = next;
    root = refGfMul(root, 2n);
  }
  const rem = new Array<bigint>(parityCount).fill(0n);
  for (const d of data) {
    const fb = d ^ rem[0];
    for (let j = 0; j < parityCount - 1; j++) {
      rem[j] = rem[j + 1] ^ (fb !== 0n ? refGfMul(gen[j + 1], fb) : 0n);
    }
    rem[parityCount - 1] = fb !== 0n ? refGfMul(gen[parityCount], fb) : 0n;
  }
  return rem;
}

function refBytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function refComputeLaneFrameAnchor(laneId: number, wavelengths: Float64Array): string {
  const utf8 = new TextEncoder();
  const domain = utf8.encode("WLS_SPECTRAL_GAP_FRAME_ANCHOR/1\0");
  const meta = new ArrayBuffer(5);
  const mv = new DataView(meta);
  mv.setUint8(0, laneId);
  mv.setUint32(1, wavelengths.length, true);
  const body = new ArrayBuffer(wavelengths.length * 8);
  const bv = new DataView(body);
  for (let i = 0; i < wavelengths.length; i++) bv.setFloat64(i * 8, wavelengths[i], true);
  const h = sha256.create();
  h.update(domain);
  h.update(new Uint8Array(meta));
  h.update(new Uint8Array(body));
  return refBytesToHex(h.digest());
}

describe("Direction 3 — Optimized Zero-Copy Float64Array & GF(2^41) Pipeline Equivalence", () => {
  it("matches BigInt Hamming(47,41) bit-for-bit across bit-31/32 boundaries, all 47 single-bit flips, and 512 nm ULP boundary", () => {
    const probes: bigint[] = [
      0n,
      1n,
      (1n << 31n) - 1n,
      1n << 31n,
      (1n << 32n) - 1n,
      1n << 32n,
      0x15555555555n,
      0x0aaaaaaaaaan,
      0x1ffffffffffn,
    ];
    let state = 0x574c535f48414d4dn;
    for (let i = 0; i < 64; i++) {
      state ^= state >> 12n;
      state ^= (state << 25n) & 0xffff_ffff_ffff_ffffn;
      state ^= state >> 27n;
      probes.push(state & 0x1ffffffffffn);
    }

    const scratch = new Uint32Array(4);
    const outLo = new Uint32Array(1);
    const outHi = new Uint32Array(1);

    for (const data41 of probes) {
      const refCw = refHammingEncode41(data41);
      expect(hammingEncode41(data41)).toBe(refCw);

      const decodedClean = hammingDecode47(refCw);
      expect(decodedClean.data41).toBe(data41);
      expect(decodedClean.correctedBitPosition).toBeNull();

      // Verify zero-allocation 32-bit pack/unpack across active lanes (including Lane 5 which crosses 512 nm)
      const laneId = HUB_LANE_IDS.FINANCIAL_RECEIPT;
      const dNum = Number(data41);
      const nmFromParts = packHubWavelengthFromParts(laneId, dNum >>> 0, Math.floor(dNum / 4294967296));
      const nmCanonical = packHubWavelength(laneId, data41);
      expect(Object.is(nmFromParts, nmCanonical)).toBe(true);

      decodeHubWavelengthInto(nmFromParts, scratch, 0);
      expect(scratch[0]).toBe(laneId);
      expect(BigInt(scratch[2] * 4294967296 + scratch[1])).toBe(data41);
      expect(scratch[3]).toBe(0);

      expect(tryDecodeHubWavelengthForLane(nmFromParts, laneId, outLo, outHi, 0)).toBe(0);
      expect(BigInt(outHi[0] * 4294967296 + outLo[0])).toBe(data41);
    }

    // Exhaustive single-bit flip check across all 47 positions on a 512 nm boundary payload (Bin 42 = lane 5, bin&7 = 2)
    const boundaryData41 = 0x13579bdf024n;
    const cw = hammingEncode41(boundaryData41);
    for (let bit = 0; bit < 47; bit++) {
      const flippedCw = cw ^ (1n << BigInt(bit));
      const dec = hammingDecode47(flippedCw);
      expect(dec.data41).toBe(boundaryData41);
      expect(dec.correctedBitPosition).toBe(bit + 1);

      const flippedNm = pack51BitsToWavelength((BigInt(HUB_LANE_IDS.FINANCIAL_RECEIPT) << 47n) | flippedCw);
      decodeHubWavelengthInto(flippedNm, scratch, 0);
      expect(scratch[0]).toBe(HUB_LANE_IDS.FINANCIAL_RECEIPT);
      expect(BigInt(scratch[2] * 4294967296 + scratch[1])).toBe(boundaryData41);
      expect(scratch[3]).toBe(bit + 1);
    }

    // Verify 512.0 nm exact boundary (Bin 42, gap = 3 * 2^41) round-trips cleanly and rejects half-ULP off-grid
    const nm512 = 512.0;
    expect(isSpectralGapValue(nm512)).toBe(true);
    expect(isSpectralGapValue(nm512 - 2 ** -44)).toBe(false);
    expect(tryDecodeHubWavelengthForLane(nm512 - 2 ** -44, HUB_LANE_IDS.FINANCIAL_RECEIPT, outLo, outHi, 0)).toBe(-1);
  });

  it("matches BigInt GF(2^41) Reed-Solomon parity bit-for-bit across parity counts 1..16 and recovers max burst erasures + unknown errors", () => {
    const dataLen = 64;
    const payloads: bigint[] = [];
    for (let i = 0; i < dataLen; i++) {
      payloads.push(((BigInt(i + 1) * 0x1baddad55n) ^ (BigInt(i) << 33n)) & 0x1ffffffffffn);
    }
    const frame = createLaneFrame(HUB_LANE_IDS.P2P_FILE_SHARING, payloads);

    // Test across all syndrome shift branches: j < 9 (1,2,4,8), j === 9 (9), j > 9 (10,16)
    for (const parityCount of [1, 2, 4, 8, 9, 10, 16]) {
      const refParity = refRsComputeParity(payloads, parityCount);
      const protectedFrame = encodeReedSolomonFrame(frame, parityCount);
      expect(protectedFrame.frame.length).toBe(dataLen + parityCount);

      for (let j = 0; j < parityCount; j++) {
        const unpacked = unpackHubWavelength(protectedFrame.frame.wavelengths[dataLen + j]);
        expect(unpacked.data41).toBe(refParity[j]);
      }
    }

    // Maximum burst erasure (s = 16 with p = 16)
    const rs16 = encodeReedSolomonFrame(frame, 16);
    const maxBurst: (number | null)[] = Array.from(rs16.frame.wavelengths);
    for (let i = 20; i < 36; i++) maxBurst[i] = null;
    const recoveredBurst = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      dataLength: dataLen,
      parityCount: 16,
      wavelengths: maxBurst,
    });
    expect(recoveredBurst.correctedErasures).toBe(16);
    expect(recoveredBurst.correctedSymbolErrors).toBe(0);
    expect(equalLaneFrames(recoveredBurst.frame, frame)).toBe(true);

    // Maximum unknown symbol errors (e = 8 with p = 16)
    const maxUnknown = Array.from(rs16.frame.wavelengths);
    for (let k = 0; k < 8; k++) {
      maxUnknown[k * 9] = packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, BigInt(k + 1));
    }
    const recoveredUnknown = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      dataLength: dataLen,
      parityCount: 16,
      wavelengths: maxUnknown,
    });
    expect(recoveredUnknown.correctedErasures).toBe(0);
    expect(recoveredUnknown.correctedSymbolErrors).toBe(8);
    expect(equalLaneFrames(recoveredUnknown.frame, frame)).toBe(true);

    // Combined s = 6 erasures + e = 5 unknown errors (2*5 + 6 = 16) + 2 Hamming single-bit flips
    const mixed: (number | null)[] = Array.from(rs16.frame.wavelengths);
    for (let i = 0; i < 6; i++) mixed[i] = null;
    for (let k = 0; k < 5; k++) {
      mixed[10 + k * 5] = packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 0x1ffffffffffn ^ BigInt(k));
    }
    mixed[50] = pack51BitsToWavelength(unpackWavelengthTo51Bits(mixed[50]!) ^ (1n << 17n));
    mixed[55] = pack51BitsToWavelength(unpackWavelengthTo51Bits(mixed[55]!) ^ (1n << 40n));
    const recoveredMixed = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      dataLength: dataLen,
      parityCount: 16,
      wavelengths: mixed,
    });
    expect(recoveredMixed.correctedErasures).toBe(6);
    expect(recoveredMixed.correctedSymbolErrors).toBe(5);
    expect(recoveredMixed.hammingCorrectedBits).toBe(2);
    expect(equalLaneFrames(recoveredMixed.frame, frame)).toBe(true);

    // Exceeding capacity (s = 17 > 16) fails closed
    const overCapacity: (number | null)[] = Array.from(rs16.frame.wavelengths);
    for (let i = 0; i < 17; i++) overCapacity[i] = null;
    expect(() =>
      decodeReedSolomonFrame({
        laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
        dataLength: dataLen,
        parityCount: 16,
        wavelengths: overCapacity,
      }),
    ).toThrow(SpectralResilienceError);
  });

  it("matches canonical LE SHA-256 reference for zero-copy sliced frames and runs 1,024-symbol P2P chunk pipeline within bounded time", () => {
    const chunkSize = 1024;
    const payloads: bigint[] = new Array(chunkSize);
    for (let i = 0; i < chunkSize; i++) {
      payloads[i] = ((BigInt(i) * 0x123456789n) ^ 0x15555555555n) & 0x1ffffffffffn;
    }

    const t0 = performance.now();
    const frame = createLaneFrame(HUB_LANE_IDS.P2P_FILE_SHARING, payloads);
    const sliced = sliceLaneFrame(frame, 17, 145);
    expect(sliced.wavelengths.buffer).toBe(frame.wavelengths.buffer);
    expect(sliced.byteOffset).toBe(17 * Float64Array.BYTES_PER_ELEMENT);

    // Zero-copy LE anchor matches independent DataView SHA-256 reference on both full and offset-sliced frames
    expect(computeLaneFrameAnchor(frame)).toBe(refComputeLaneFrameAnchor(frame.laneId, frame.wavelengths));
    expect(computeLaneFrameAnchor(sliced)).toBe(refComputeLaneFrameAnchor(sliced.laneId, sliced.wavelengths));

    // Full RS(1024 + 8) encode + burst erasure & unknown error decode + Merkle root
    const protectedChunk = encodeReedSolomonFrame(frame, 8);
    const damaged: (number | null)[] = Array.from(protectedChunk.frame.wavelengths);
    damaged[12] = null;
    damaged[13] = null;
    damaged[300] = packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 0x1aaaaaaaaaan);
    damaged[900] = packHubWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 0x05555555555n);

    const recovered = decodeReedSolomonFrame({
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      dataLength: chunkSize,
      parityCount: 8,
      wavelengths: damaged,
    });
    expect(recovered.correctedErasures).toBe(2);
    expect(recovered.correctedSymbolErrors).toBe(2);
    expect(equalLaneFrames(recovered.frame, frame)).toBe(true);

    const seqRoot = computeWavelengthSequenceMerkleRoot(recovered.frame.wavelengths);
    expect(seqRoot).toBe(computeWavelengthSequenceMerkleRoot(frame.wavelengths));

    const elapsedMs = performance.now() - t0;
    // Generous non-flaky bound (actual runtime is ~40 ms) to catch catastrophic allocation regressions
    expect(elapsedMs).toBeLessThan(2000);
  });

  it("enforces WLS-only boundary across optimized frame/RS modules and records Direction 3 completion", () => {
    const modules = [
      "shared/wls-spectral-gap-v2.ts",
      "shared/wls-spectral-gap-frames.ts",
      "shared/wls-spectral-resilience.ts",
    ];
    for (const relPath of modules) {
      const source = readFileSync(resolve(process.cwd(), relPath), "utf8");
      const stripped = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      expect(stripped).not.toMatch(/\bWebAssembly\b/);
      expect(stripped).not.toMatch(/\bchild_process\b/);
      expect(stripped).not.toMatch(/\bpython3?\b/i);
      expect(stripped).not.toMatch(/\brustc\b|\bcargo\b/i);
    }

    const dir3 = SPECTRAL_GAP_DIRECTIONS.find((d) => d.number === 3);
    expect(dir3).toBeDefined();
    expect(dir3!.status).toContain("Complete");
    expect(dir3!.detail).toContain("zero WebAssembly or foreign-language runtimes");
  });
});
