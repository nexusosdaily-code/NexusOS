// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { VM_MAX_CYCLES } from "@shared/vm-security";
import { verifyGoldenBijectionVectors } from "@shared/wls-spectral-gap-clean-verifier";
import {
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  WlsSpectralGapHost,
  compileWlsSpectralGapStrict,
  runWlsSpectralGap,
} from "@shared/wls-spectral-gap-runtime";
import {
  createHilbertTupleFrame,
  packHilbertTupleFrameToBuffer,
} from "@shared/wls-spectral-gap-tuples";
import {
  WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
  WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE,
  WlsNativeSelfVerifierError,
  runWlsSpectralGapStandaloneSelfVerifier,
  verifyGoldenBijectionVectorsInWls,
} from "@shared/wls-spectral-gap-self-verifier";
import {
  SPECTRAL_GAP_BOUNDARIES,
  SPECTRAL_GAP_DIRECTIONS,
  SPECTRAL_GAP_ESTABLISHED_LAYERS,
} from "@shared/wls-spectral-gap-research-record";
import { SPECTRAL_GAP_BIJECTION_VECTORS_PATH } from "../../../scripts/wls-spectral-gap-bijection-vectors";

describe("WLS_SPECTRAL_GAP_SELF_VERIFIER/1 — WLS-native spectral-gap self-verifier", () => {
  it("executes the canonical standalone WLS-CORE-GAP/1 self-verifier under strict static lane checking", () => {
    const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
    expect(compiled.profile).toBe(WLS_SPECTRAL_GAP_RUNTIME_PROFILE);
    expect(compiled.laneCheck.profile).toBe(WLS_SPECTRAL_LANE_CHECK_PROFILE);
    expect(compiled.laneCheck.ok).toBe(true);
    expect(compiled.laneCheck.diagnostics).toHaveLength(0);

    const audit = runWlsSpectralGapStandaloneSelfVerifier();
    expect(audit.profile).toBe(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(audit.runtimeProfile).toBe(WLS_SPECTRAL_GAP_RUNTIME_PROFILE);
    expect(audit.laneCheckProfile).toBe(WLS_SPECTRAL_LANE_CHECK_PROFILE);
    expect(audit.passed).toBe(true);
    expect(audit.gridBoundariesOk).toBe(true);
    expect(audit.ulp512TransitionOk).toBe(true);
    expect(audit.negativeRejectionsOk).toBe(true);
    expect(audit.laneIsolationOk).toBe(true);
    expect(audit.merkleAnchorsOk).toBe(true);
    expect(audit.tupleBijectionOk).toBe(true);
    expect(audit.checksPassed).toBe(6);
    expect(audit.checksTotal).toBe(6);
    expect(audit.merkleRoot).toMatch(/^[0-9a-f]{64}$/);
    expect(audit.cycleCount).toBeGreaterThan(0);
    expect(audit.cycleCount).toBeLessThan(VM_MAX_CYCLES);
    expect(audit.staticLaneDiagnostics).toBe(0);
  });

  it("verifies 100% of frozen golden bijection vectors and negative cases in exact agreement with the clean-room verifier", () => {
    const committedText = readFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, "utf8");
    const doc = JSON.parse(committedText) as Record<string, unknown>;

    const cleanReport = verifyGoldenBijectionVectors(doc);
    const wlsReport = verifyGoldenBijectionVectorsInWls(doc);

    expect(cleanReport.passed).toBe(true);
    expect(wlsReport.passed).toBe(true);
    expect(wlsReport.profile).toBe(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(wlsReport.binBoundaryCount).toBe(cleanReport.binBoundaryCount);
    expect(wlsReport.binBoundaryCount).toBe(256);
    expect(wlsReport.ulp512TransitionCount).toBe(cleanReport.ulp512TransitionCount);
    expect(wlsReport.ulp512TransitionCount).toBe(7);
    expect(wlsReport.tupleWavelengthCount).toBe(cleanReport.tupleVectorCount);
    expect(wlsReport.tupleWavelengthCount).toBe(38);
    expect(wlsReport.frameWavelengthCount).toBe(cleanReport.frameTupleCount);
    expect(wlsReport.frameWavelengthCount).toBe(4);
    expect(wlsReport.auxByteDomainCount).toBe(256);
    expect(wlsReport.negativeHexRejectionCount).toBe(9);
    expect(wlsReport.negativeAuxByteRejectionCount).toBe(2);
    expect(wlsReport.negativePacked59RejectionCount).toBe(2);
    expect(wlsReport.negativeTupleBytesRejectionCount).toBe(2);
    expect(wlsReport.negativeFrameBufferRejectionCount).toBe(2);
    expect(wlsReport.negativeRejectionCount).toBe(cleanReport.negativeRejectionCount);
    expect(wlsReport.negativeRejectionCount).toBe(17);
    expect(wlsReport.compileTimeLaneRejectionCount).toBe(5);
    expect(wlsReport.totalVectorsVerified).toBe(256 + 7 + 38 + 4 + 17);
  });

  it("fails closed on mutated positive vectors, valid inputs smuggled into all 5 negative kinds, and direct invalid unpack calls", () => {
    const committedText = readFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, "utf8");
    const parsed = JSON.parse(committedText) as {
      binBoundaryVectors: { ieee754Hex: string }[];
      tupleVectors: { auxByte: number; packed59Hex: string; tupleBytesHex: string }[];
      frameVector: { bufferHex: string; anchorSha256: string };
      negativeVectors: { kind: string; value: unknown }[];
    };

    // 1-bit flip in positive golden bin vector must fail closed
    const mutatedPositive = structuredClone(parsed);
    const orig = mutatedPositive.binBoundaryVectors[0].ieee754Hex;
    mutatedPositive.binBoundaryVectors[0].ieee754Hex = (BigInt(`0x${orig}`) ^ 1n)
      .toString(16)
      .padStart(16, "0");
    expect(() => verifyGoldenBijectionVectorsInWls(mutatedPositive)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Mutated positive 59-bit tuple vector must fail closed
    const mutatedTuple59 = structuredClone(parsed);
    mutatedTuple59.tupleVectors[0].packed59Hex = "000000000000001";
    expect(() => verifyGoldenBijectionVectorsInWls(mutatedTuple59)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Mutated positive 9-byte tuple vector must fail closed
    const mutatedTupleBytes = structuredClone(parsed);
    mutatedTupleBytes.tupleVectors[0].tupleBytesHex = "0000000000c0774001";
    expect(() => verifyGoldenBijectionVectorsInWls(mutatedTupleBytes)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Mutated positive WLSHT001 frame buffer must fail closed
    const mutatedFrame = structuredClone(parsed);
    mutatedFrame.frameVector.bufferHex = `a8${mutatedFrame.frameVector.bufferHex.slice(2)}`;
    expect(() => verifyGoldenBijectionVectorsInWls(mutatedFrame)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Mutated positive WLSHT001 frame anchor must fail closed
    const mutatedAnchor = structuredClone(parsed);
    mutatedAnchor.frameVector.anchorSha256 = "0".repeat(64);
    expect(() => verifyGoldenBijectionVectorsInWls(mutatedAnchor)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Replacing ANY of the 5 negative vector kinds with a valid value must fail closed
    const validSubstitutions: ReadonlyArray<{ kind: string; validValue: unknown }> = [
      { kind: "ieee754Hex", validValue: "4080000000000000" },
      { kind: "auxByte", validValue: 199 },
      { kind: "packed59Hex", validValue: "000000000000000" },
      { kind: "tupleBytesHex", validValue: "0000000000c0774000" },
      { kind: "frameBufferHex", validValue: parsed.frameVector.bufferHex },
    ];
    for (const sub of validSubstitutions) {
      const mutatedNegative = structuredClone(parsed);
      const target = mutatedNegative.negativeVectors.find((entry) => entry.kind === sub.kind);
      expect(target).toBeDefined();
      target!.value = sub.validValue;
      expect(() => verifyGoldenBijectionVectorsInWls(mutatedNegative)).toThrow(
        WlsNativeSelfVerifierError,
      );
    }

    // Unknown negative vector kind must fail closed instead of being silently skipped
    const unknownNegativeKind = structuredClone(parsed);
    unknownNegativeKind.negativeVectors.push({ kind: "unknownKind", value: "00" });
    expect(() => verifyGoldenBijectionVectorsInWls(unknownNegativeKind)).toThrow(
      WlsNativeSelfVerifierError,
    );

    // Direct WLS calls to unpack / unpack_hex / tuple / frame builtins on invalid inputs halt the VM with an error
    const badUnpack = runWlsSpectralGap(
      compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse spectral_gap.unpack(382.5)"),
    );
    expect(badUnpack.vm.error).toContain("exact 44-bit spectral-gap grid point");

    const badHexNan = runWlsSpectralGap(
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_hex("7ff8000000000000")'),
    );
    expect(badHexNan.vm.error).toContain("finite");

    const badHexMalformed = runWlsSpectralGap(
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_hex("not-hex")'),
    );
    expect(badHexMalformed.vm.error).toContain("16 hexadecimal characters");

    const badAuxReserved = runWlsSpectralGap(
      compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_aux_byte(200)"),
    );
    expect(badAuxReserved.vm.error).toContain("reserved OAM mode");

    const badTuple59Bit59 = runWlsSpectralGap(
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_tuple59_hex("0800000000000000")'),
    );
    expect(badTuple59Bit59.vm.error).toContain("59-bit unsigned bigint");

    const badTupleBytesOffGrid = runWlsSpectralGap(
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_tuple_bytes_hex("0100000000c0774000")'),
    );
    expect(badTupleBytesOffGrid.vm.error).toContain("exact 44-bit spectral-gap grid point");

    const badFrameMagic = runWlsSpectralGap(
      compileWlsSpectralGapStrict('WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_tuple_frame_hex("a84c5348543030310400000000000000")'),
    );
    expect(badFrameMagic.vm.error).toContain("magic");

    // Host capabilities may not shadow any spectral-gap verification builtins
    for (const builtin of [
      "spectral_gap.unpack",
      "spectral_gap.is_valid_hex",
      "spectral_gap.unpack_hex",
      "spectral_gap.is_valid_aux_byte",
      "spectral_gap.unpack_aux_byte",
      "spectral_gap.is_valid_tuple59_hex",
      "spectral_gap.unpack_tuple59_hex",
      "spectral_gap.is_valid_tuple_bytes_hex",
      "spectral_gap.unpack_tuple_bytes_hex",
      "spectral_gap.is_valid_tuple_frame_hex",
      "spectral_gap.unpack_tuple_frame_hex",
    ]) {
      expect(() =>
        runWlsSpectralGap(compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse 1"), {
          capabilities: { [builtin]: () => "shadowed" },
        }),
      ).toThrow("conflicts with a WLS-CORE-GAP/1 spectral-gap operation");
    }
  });

  it("rejects valid-header WLSHT001 buffers with corrupted tuple payloads in both is_valid_tuple_frame_hex and unpack_tuple_frame_hex", () => {
    const committedText = readFileSync(SPECTRAL_GAP_BIJECTION_VECTORS_PATH, "utf8");
    const parsed = JSON.parse(committedText) as {
      frameVector: { bufferHex: string; tupleCount: number };
    };
    const validHex = parsed.frameVector.bufferHex;
    const validHeaderHex = validHex.slice(0, 32); // 16-byte WLSHT001 header (magic + tupleCount + reserved=0)

    const hexToBytes = (hex: string): Uint8Array => {
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) {
        out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      }
      return out;
    };
    const bytesToHex = (bytes: Uint8Array): string =>
      Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

    // Overwrites a single float64 field (0=lambdaNm, 1=oam, 2=polBit, 3=dirBit) in a tuple while keeping the 16-byte WLSHT001 header untouched
    const mutateTupleField = (tupleIndex: number, fieldIndex: 0 | 1 | 2 | 3, value: number): string => {
      const bytes = hexToBytes(validHex);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const byteOffset = 16 + (tupleIndex * 4 + fieldIndex) * 8;
      view.setFloat64(byteOffset, value, true);
      return bytesToHex(bytes);
    };

    // Overwrites raw IEEE-754 big-endian bit pattern as little-endian float64 inside a tuple slot
    const mutateTupleFieldBits = (tupleIndex: number, fieldIndex: 0 | 1 | 2 | 3, ieee754BeBits: bigint): string => {
      const bytes = hexToBytes(validHex);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const byteOffset = 16 + (tupleIndex * 4 + fieldIndex) * 8;
      view.setBigUint64(byteOffset, ieee754BeBits, true);
      return bytesToHex(bytes);
    };

    const isValidProgram = compileWlsSpectralGapStrict(
      "WLS-CORE-GAP/1\ncollapse spectral_gap.is_valid_tuple_frame_hex(buf)",
    );
    const unpackProgram = compileWlsSpectralGapStrict(
      "WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_tuple_frame_hex(buf)",
    );

    // Baseline: unmodified valid-header golden WLSHT001 buffer succeeds in both builtins
    const baselineValid = runWlsSpectralGap(isValidProgram, { globals: { buf: validHex } });
    expect(baselineValid.vm.error).toBeNull();
    expect(baselineValid.vm.result).toBe(true);

    const baselineUnpack = runWlsSpectralGap(unpackProgram, { globals: { buf: validHex } });
    expect(baselineUnpack.vm.error).toBeNull();
    expect((baselineUnpack.vm.result as Record<string, unknown>).tupleCount).toBe(parsed.frameVector.tupleCount);

    const mutatedCases: ReadonlyArray<{
      label: string;
      bufferHex: string;
      expectedError: RegExp;
    }> = [
      // Off-grid wavelengths
      {
        label: "tuple 0 half-ULP off-grid wavelength (380 + 2^-44)",
        bufferHex: mutateTupleFieldBits(0, 0, 0x4077c00000000001n),
        expectedError: /Tuple 0:.*exact 44-bit spectral-gap grid point/,
      },
      {
        label: "tuple 1 guard-band off-grid wavelength (382.5 nm)",
        bufferHex: mutateTupleField(1, 0, 382.5),
        expectedError: /Tuple 1:.*exact 44-bit spectral-gap grid point/,
      },
      {
        label: "tuple 2 out-of-range upper bound wavelength (780.0 nm)",
        bufferHex: mutateTupleField(2, 0, 780),
        expectedError: /Tuple 2:/,
      },
      {
        label: "tuple 3 non-finite NaN wavelength",
        bufferHex: mutateTupleField(3, 0, Number.NaN),
        expectedError: /Tuple 3:/,
      },
      {
        label: "tuple 0 negative wavelength (-380.0 nm)",
        bufferHex: mutateTupleField(0, 0, -380),
        expectedError: /Tuple 0:/,
      },

      // OAM >= 50 and invalid OAM values
      {
        label: "tuple 0 reserved OAM = 50",
        bufferHex: mutateTupleField(0, 1, 50),
        expectedError: /OAM mode must be an integer 0–49/,
      },
      {
        label: "tuple 3 reserved OAM = 63",
        bufferHex: mutateTupleField(3, 1, 63),
        expectedError: /OAM mode must be an integer 0–49/,
      },
      {
        label: "tuple 1 negative OAM = -1",
        bufferHex: mutateTupleField(1, 1, -1),
        expectedError: /OAM mode must be an integer 0–49/,
      },
      {
        label: "tuple 2 fractional OAM = 1.5",
        bufferHex: mutateTupleField(2, 1, 1.5),
        expectedError: /OAM mode must be an integer 0–49/,
      },
      {
        label: "tuple 0 negative-zero OAM = -0",
        bufferHex: mutateTupleField(0, 1, -0),
        expectedError: /OAM mode must not be -0/,
      },

      // Invalid polarisation bits
      {
        label: "tuple 0 polarisation bit = 2",
        bufferHex: mutateTupleField(0, 2, 2),
        expectedError: /Polarisation bit must be 0 or 1/,
      },
      {
        label: "tuple 1 polarisation bit = -1",
        bufferHex: mutateTupleField(1, 2, -1),
        expectedError: /Polarisation bit must be 0 or 1/,
      },
      {
        label: "tuple 2 fractional polarisation bit = 0.5",
        bufferHex: mutateTupleField(2, 2, 0.5),
        expectedError: /Polarisation bit must be 0 or 1/,
      },
      {
        label: "tuple 3 negative-zero polarisation bit = -0",
        bufferHex: mutateTupleField(3, 2, -0),
        expectedError: /Polarisation bit must not be -0/,
      },
      {
        label: "tuple 0 NaN polarisation bit",
        bufferHex: mutateTupleField(0, 2, Number.NaN),
        expectedError: /Polarisation bit must be 0 or 1/,
      },

      // Invalid direction bits
      {
        label: "tuple 0 direction bit = 2",
        bufferHex: mutateTupleField(0, 3, 2),
        expectedError: /Propagation direction bit must be 0 or 1/,
      },
      {
        label: "tuple 1 direction bit = -1",
        bufferHex: mutateTupleField(1, 3, -1),
        expectedError: /Propagation direction bit must be 0 or 1/,
      },
      {
        label: "tuple 2 fractional direction bit = 0.5",
        bufferHex: mutateTupleField(2, 3, 0.5),
        expectedError: /Propagation direction bit must be 0 or 1/,
      },
      {
        label: "tuple 3 negative-zero direction bit = -0",
        bufferHex: mutateTupleField(3, 3, -0),
        expectedError: /Propagation direction bit must not be -0/,
      },
      {
        label: "tuple 1 NaN direction bit",
        bufferHex: mutateTupleField(1, 3, Number.NaN),
        expectedError: /Propagation direction bit must be 0 or 1/,
      },

      // Trailing payload bytes
      {
        label: "1 trailing byte appended to valid WLSHT001 payload",
        bufferHex: `${validHex}00`,
        expectedError: /Buffer byteLength 145 does not match expected 144 bytes/,
      },
      {
        label: "8 trailing bytes (one extra float64) appended to valid WLSHT001 payload",
        bufferHex: `${validHex}0000000000000000`,
        expectedError: /Buffer byteLength 152 does not match expected 144 bytes/,
      },
      {
        label: "32 trailing bytes (extra valid tuple beyond header tupleCount) appended",
        bufferHex: `${validHex}${validHex.slice(32, 96)}`,
        expectedError: /Buffer byteLength 176 does not match expected 144 bytes/,
      },

      // Truncated payload bytes
      {
        label: "1 byte truncated from end of WLSHT001 payload",
        bufferHex: validHex.slice(0, -2),
        expectedError: /Buffer byteLength 143 does not match expected 144 bytes/,
      },
      {
        label: "8 bytes truncated (missing final dirBit)",
        bufferHex: validHex.slice(0, -16),
        expectedError: /Buffer byteLength 136 does not match expected 144 bytes/,
      },
      {
        label: "32 bytes truncated (only 3 tuples for tupleCount=4)",
        bufferHex: validHex.slice(0, -64),
        expectedError: /Buffer byteLength 112 does not match expected 144 bytes/,
      },
      {
        label: "header-only 16 bytes with tupleCount=4 and no payload",
        bufferHex: validHeaderHex,
        expectedError: /Buffer byteLength 16 does not match expected 144 bytes/,
      },
    ];

    for (const testCase of mutatedCases) {
      // Every negative test case preserves the exact valid 16-byte WLSHT001 header
      expect(testCase.bufferHex.slice(0, 32), testCase.label).toBe(validHeaderHex);

      // is_valid_tuple_frame_hex must return false without faulting
      const validRun = runWlsSpectralGap(isValidProgram, { globals: { buf: testCase.bufferHex } });
      expect(validRun.vm.error, `${testCase.label}: is_valid_tuple_frame_hex vm.error`).toBeNull();
      expect(validRun.vm.result, `${testCase.label}: is_valid_tuple_frame_hex result`).toBe(false);

      // unpack_tuple_frame_hex must halt the VM with the expected fail-closed error
      const unpackRun = runWlsSpectralGap(unpackProgram, { globals: { buf: testCase.bufferHex } });
      expect(unpackRun.vm.error, `${testCase.label}: unpack_tuple_frame_hex vm.error`).toMatch(
        testCase.expectedError,
      );
    }
  });

  it("enforces the strict WLS-only boundary with zero foreign-language runtimes or imports inside WavelengthScript", () => {
    const wlsModules = [
      "shared/wls-spectral-gap-self-verifier.ts",
      "shared/wls-spectral-gap-runtime.ts",
      "shared/wls-spectral-gap-tuples.ts",
      "shared/wls-spectral-lane-typecheck.ts",
    ];
    for (const relPath of wlsModules) {
      const source = readFileSync(resolve(process.cwd(), relPath), "utf8");
      const stripped = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      expect(stripped).not.toMatch(/\bchild_process\b/);
      expect(stripped).not.toMatch(/\bpython3?\b/i);
      expect(stripped).not.toMatch(/\bWebAssembly\b/);
      expect(stripped).not.toMatch(/\brustc\b|\bcargo\b/i);
    }
  });

  it("documents WLS_SPECTRAL_GAP_SELF_VERIFIER/1 and the WLS-only boundary in research disclosures", () => {
    const layer4 = SPECTRAL_GAP_ESTABLISHED_LAYERS.find((l) => l.profile === "WLS_SPECTRAL_GAP_TUPLES/1");
    expect(layer4?.established).toContain(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(layer4?.verification).toContain("wls-spectral-gap-self-verifier");

    const dir2 = SPECTRAL_GAP_DIRECTIONS.find((d) => d.number === 2);
    expect(dir2?.title).toContain("WLS-native");
    expect(dir2?.status).toContain(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(dir2?.status).toContain("WLS-only");

    expect(
      SPECTRAL_GAP_BOUNDARIES.some((b) => b.includes("strictly WLS-only")),
    ).toBe(true);

    const disclosure = readFileSync(
      resolve(process.cwd(), "docs/scientific-attribution-and-prior-art-disclosure.md"),
      "utf8",
    );
    expect(disclosure).toContain(WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE);
    expect(disclosure).toContain("shared/wls-spectral-gap-self-verifier.ts");
    expect(disclosure).toContain("strictly WLS-only");
  });

  it("fails closed across all eight WLS-CORE-GAP/1 tuple and frame builtins on malformed types, -0, fractional values, bad hex, truncated buffers, and wrong arity", () => {
    const runWithInput = (builtin: string, input: unknown) =>
      runWlsSpectralGap(
        compileWlsSpectralGapStrict(`WLS-CORE-GAP/1\ncollapse ${builtin}(input)`),
        { globals: { input: input as never } },
      );

    const expectPairFailsClosed = (
      isValidBuiltin: string,
      unpackBuiltin: string,
      input: unknown,
      expectedErrorPattern: RegExp,
    ) => {
      const validRun = runWithInput(isValidBuiltin, input);
      expect(validRun.vm.error).toBeNull();
      expect(validRun.vm.result).toBe(false);

      const unpackRun = runWithInput(unpackBuiltin, input);
      expect(unpackRun.vm.error).not.toBeNull();
      expect(unpackRun.vm.error).toMatch(expectedErrorPattern);
    };

    const bytesToHex = (ab: ArrayBuffer): string =>
      Array.from(new Uint8Array(ab), (b) => b.toString(16).padStart(2, "0")).join("");

    // Positive controls confirm each builtin pair accepts canonical valid inputs
    const validFrameBuf = packHilbertTupleFrameToBuffer(
      createHilbertTupleFrame([{ lambdaNm: 380, oam: 0, pol: "H", dir: "+k" }]),
    );
    const validFrameHex = bytesToHex(validFrameBuf);

    for (const [isValidBuiltin, unpackBuiltin, validInput] of [
      ["spectral_gap.is_valid_aux_byte", "spectral_gap.unpack_aux_byte", 0],
      ["spectral_gap.is_valid_aux_byte", "spectral_gap.unpack_aux_byte", 199],
      ["spectral_gap.is_valid_tuple59_hex", "spectral_gap.unpack_tuple59_hex", "000000000000000"],
      ["spectral_gap.is_valid_tuple_bytes_hex", "spectral_gap.unpack_tuple_bytes_hex", "0000000000c0774000"],
      ["spectral_gap.is_valid_tuple_frame_hex", "spectral_gap.unpack_tuple_frame_hex", validFrameHex],
    ] as const) {
      const validRun = runWithInput(isValidBuiltin, validInput);
      expect(validRun.vm.error).toBeNull();
      expect(validRun.vm.result).toBe(true);

      const unpackRun = runWithInput(unpackBuiltin, validInput);
      expect(unpackRun.vm.error).toBeNull();
      expect(unpackRun.vm.result).toBeTruthy();
    }

    // 1. is_valid_aux_byte & unpack_aux_byte
    const negZeroLiteralValid = runWlsSpectralGap(
      compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse spectral_gap.is_valid_aux_byte(-0)"),
    );
    expect(negZeroLiteralValid.vm.error).toBeNull();
    expect(negZeroLiteralValid.vm.result).toBe(false);

    const negZeroLiteralUnpack = runWlsSpectralGap(
      compileWlsSpectralGapStrict("WLS-CORE-GAP/1\ncollapse spectral_gap.unpack_aux_byte(-0)"),
    );
    expect(negZeroLiteralUnpack.vm.error).toMatch(/-0/);

    const auxInvalidCases: ReadonlyArray<[unknown, RegExp]> = [
      [-0, /-0/],
      [0.5, /integer 0–255/],
      [199.5, /integer 0–255/],
      [-1, /integer 0–255/],
      [200, /reserved OAM mode/],
      [255, /reserved OAM mode/],
      [256, /integer 0–255/],
      ["0", /numeric auxByte/],
      [null, /numeric auxByte/],
      [true, /numeric auxByte/],
      [false, /numeric auxByte/],
      [[0], /numeric auxByte/],
      [{ auxByte: 0 }, /numeric auxByte/],
    ];
    for (const [input, pattern] of auxInvalidCases) {
      expectPairFailsClosed(
        "spectral_gap.is_valid_aux_byte",
        "spectral_gap.unpack_aux_byte",
        input,
        pattern,
      );
    }

    // Non-finite numbers are rejected at the VM boundary AND fail closed directly in host capabilities
    const directHost = new WlsSpectralGapHost();
    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => runWithInput("spectral_gap.is_valid_aux_byte", nonFinite)).toThrow(
        "Non-finite WLS arithmetic result",
      );
      expect(directHost.capabilities["spectral_gap.is_valid_aux_byte"]([nonFinite])).toBe(false);
      expect(() => directHost.capabilities["spectral_gap.unpack_aux_byte"]([nonFinite])).toThrow(
        /integer 0–255/,
      );
    }

    // 2. is_valid_tuple59_hex & unpack_tuple59_hex
    const tuple59InvalidCases: ReadonlyArray<[unknown, RegExp]> = [
      [0, /hexadecimal string/],
      [-0, /hexadecimal string/],
      [1.5, /hexadecimal string/],
      [null, /hexadecimal string/],
      [true, /hexadecimal string/],
      [["0"], /hexadecimal string/],
      [{ hex: "0" }, /hexadecimal string/],
      ["", /1–32 hexadecimal characters/],
      ["not-hex", /1–32 hexadecimal characters/],
      ["00000000000000g", /1–32 hexadecimal characters/],
      ["0x0", /1–32 hexadecimal characters/],
      ["-0", /1–32 hexadecimal characters/],
      [" 00", /1–32 hexadecimal characters/],
      ["0".repeat(33), /1–32 hexadecimal characters/],
      ["f".repeat(33), /1–32 hexadecimal characters/],
      ["0800000000000000", /59-bit unsigned bigint/],
      ["ffffffffffffffff", /59-bit unsigned bigint/],
      ["0000000000000c8", /reserved OAM mode/],
    ];
    for (const [input, pattern] of tuple59InvalidCases) {
      expectPairFailsClosed(
        "spectral_gap.is_valid_tuple59_hex",
        "spectral_gap.unpack_tuple59_hex",
        input,
        pattern,
      );
    }

    // 3. is_valid_tuple_bytes_hex & unpack_tuple_bytes_hex
    const tupleBytesInvalidCases: ReadonlyArray<[unknown, RegExp]> = [
      [0, /18-character hexadecimal string/],
      [-0, /18-character hexadecimal string/],
      [1.5, /18-character hexadecimal string/],
      [null, /18-character hexadecimal string/],
      [true, /18-character hexadecimal string/],
      [["0000000000c0774000"], /18-character hexadecimal string/],
      [{ hex: "0000000000c0774000" }, /18-character hexadecimal string/],
      ["", /even-length hexadecimal string/],
      ["0", /even-length hexadecimal string/],
      ["0000000000c077400", /even-length hexadecimal string/], // 17 chars (odd length)
      ["0000000000c07740000", /even-length hexadecimal string/], // 19 chars (odd length)
      ["0000000000c07740zz", /even-length hexadecimal string/],
      ["0x0000000000c0774000", /even-length hexadecimal string/],
      ["00", /exactly 9 bytes/], // truncated 1 byte
      ["0000000000c07740", /exactly 9 bytes/], // truncated 8 bytes
      ["0000000000c077400000", /exactly 9 bytes/], // oversized 10 bytes
      ["000000000000008000", /spectral-gap|\[380, 780\)/i], // -0.0 IEEE-754 LE
      ["000000000000f87f00", /finite/i], // NaN IEEE-754 LE
      ["000000000000f07f00", /finite/i], // +Infinity IEEE-754 LE
      ["0100000000c0774000", /exact 44-bit spectral-gap grid point/],
      ["0000000000c07740c8", /reserved OAM mode/],
    ];
    for (const [input, pattern] of tupleBytesInvalidCases) {
      expectPairFailsClosed(
        "spectral_gap.is_valid_tuple_bytes_hex",
        "spectral_gap.unpack_tuple_bytes_hex",
        input,
        pattern,
      );
    }

    // 4. is_valid_tuple_frame_hex & unpack_tuple_frame_hex
    const mutateFrameFloat = (floatIndex: number, value: number): string => {
      const copy = validFrameBuf.slice(0);
      new Float64Array(copy, 16)[floatIndex] = value;
      return bytesToHex(copy);
    };

    const nonZeroReservedBuf = validFrameBuf.slice(0);
    new DataView(nonZeroReservedBuf).setUint32(12, 1, true);

    const tupleFrameInvalidCases: ReadonlyArray<[unknown, RegExp]> = [
      [0, /hexadecimal WLSHT001 buffer string/],
      [-0, /hexadecimal WLSHT001 buffer string/],
      [1.5, /hexadecimal WLSHT001 buffer string/],
      [null, /hexadecimal WLSHT001 buffer string/],
      [true, /hexadecimal WLSHT001 buffer string/],
      [[validFrameHex], /hexadecimal WLSHT001 buffer string/],
      [{ hex: validFrameHex }, /hexadecimal WLSHT001 buffer string/],
      ["", /even-length hexadecimal string/],
      ["5", /even-length hexadecimal string/],
      [validFrameHex.slice(0, -1), /even-length hexadecimal string/], // odd-length hex
      [`${validFrameHex.slice(0, -2)}zz`, /even-length hexadecimal string/],
      ["574c534854303031", /shorter than the 16-byte tuple frame header/], // 8-byte truncated header
      ["574c53485430303101000000000000", /shorter than the 16-byte tuple frame header/], // 15-byte truncated header
      ["574c5348543030310100000000000000", /does not match expected 48 bytes/], // header only, missing payload
      [validFrameHex.slice(0, -2), /does not match expected 48 bytes/], // truncated by 1 byte
      [validFrameHex.slice(0, -16), /does not match expected 48 bytes/], // truncated by 8 bytes
      [`${validFrameHex}00`, /does not match expected 48 bytes/], // trailing byte
      [`${validFrameHex}${"00".repeat(8)}`, /does not match expected 48 bytes/], // trailing float64
      ["574c5348543030310000000000000000", /Invalid tuple count 0/],
      [bytesToHex(nonZeroReservedBuf), /Non-zero reserved flags/],
      [`00${validFrameHex.slice(2)}`, /magic/i],
      [mutateFrameFloat(0, -0), /spectral-gap|\[380, 780\)/i], // -0 lambdaNm
      [mutateFrameFloat(0, 382.5), /exact 44-bit spectral-gap grid point/], // off-grid lambdaNm
      [mutateFrameFloat(1, -0), /OAM mode must not be -0/],
      [mutateFrameFloat(1, 1.5), /OAM mode must be an integer/],
      [mutateFrameFloat(1, 50), /OAM mode must be an integer/],
      [mutateFrameFloat(2, -0), /Polarisation bit must not be -0/],
      [mutateFrameFloat(2, 0.5), /Polarisation bit must be 0 or 1/],
      [mutateFrameFloat(3, -0), /Propagation direction bit must not be -0/],
      [mutateFrameFloat(3, 0.5), /Propagation direction bit must be 0 or 1/],
    ];
    for (const [input, pattern] of tupleFrameInvalidCases) {
      expectPairFailsClosed(
        "spectral_gap.is_valid_tuple_frame_hex",
        "spectral_gap.unpack_tuple_frame_hex",
        input,
        pattern,
      );
    }

    // 5. Wrong arity (0 args and 2 args) halts the VM explicitly on all 8 tuple/frame builtins
    const allEightTupleFrameBuiltins = [
      "spectral_gap.is_valid_aux_byte",
      "spectral_gap.unpack_aux_byte",
      "spectral_gap.is_valid_tuple59_hex",
      "spectral_gap.unpack_tuple59_hex",
      "spectral_gap.is_valid_tuple_bytes_hex",
      "spectral_gap.unpack_tuple_bytes_hex",
      "spectral_gap.is_valid_tuple_frame_hex",
      "spectral_gap.unpack_tuple_frame_hex",
    ] as const;

    for (const builtin of allEightTupleFrameBuiltins) {
      const zeroArgs = runWlsSpectralGap(
        compileWlsSpectralGapStrict(`WLS-CORE-GAP/1\ncollapse ${builtin}()`),
      );
      expect(zeroArgs.vm.error).toContain(`${builtin} received the wrong number of arguments (0)`);

      const twoArgs = runWlsSpectralGap(
        compileWlsSpectralGapStrict(`WLS-CORE-GAP/1\ncollapse ${builtin}(0, 1)`),
      );
      expect(twoArgs.vm.error).toContain(`${builtin} received the wrong number of arguments (2)`);
    }
  });
});
