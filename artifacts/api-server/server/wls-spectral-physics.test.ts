import { describe, expect, it } from "vitest";
import {
  C_LIGHT,
  CE_ENTRIES,
  CE_TABLE,
  H_PLANCK,
} from "@shared/wnsp-model";
import { pack51BitsToWavelength, packSpectralGap, unpackSpectralGap } from "@shared/wls-spectral-gap";
import {
  HUB_LANE_IDS,
  Q51_CAPABILITY_BITS,
  Q51_LANE_MANIFOLD_TABLE,
  Q51_SUBMANIFOLD_TABLE,
  getQ51BinCapabilityMask,
  getQ51LaneCapabilityMask,
  getQ51LaneManifoldEntry,
  getQ51SubManifoldCell,
  hasQ51BinCapability,
  hasQ51LaneCapability,
  packHubWavelength,
  unpackHubWavelength,
} from "@shared/wls-spectral-gap-v2";
import { encodeLaneTextFrame } from "@shared/wls-spectral-gap-frames";
import {
  PLANCK_LENGTH_M,
  PLANCK_MASS_KG,
  Q51_NOISE_FLOOR_PROFILE,
  Q51_PREFILTER_PROFILE,
  REFERENCE_GREEN_NM,
  VACUUM_HEARTBEAT_GAP_VALUE,
  WLS_SPECTRAL_PHYSICS_PROFILE,
  computeLaneFramePhysics,
  computeOamNullCoreRadiusM,
  computeSpectralWordPhysics,
  computeWgmCavityRadiusM,
  createVacuumHeartbeatWavelength,
  evaluatePayloadNoiseFloor,
  evaluateWavelengthNoiseFloor,
  getRussellHarmonicPosition,
  hypercubeDistance51,
  hypercubeMirrorWavelength,
  isVacuumHeartbeatWavelength,
  prefilterQ51Frame,
  prefilterQ51Word,
  runQ51PrefilterBeforeCrypto,
  scaleWavelengthByOctave,
  unscaleWavelengthFromOctave,
  verifyFrameMassConservation,
} from "@shared/wls-spectral-physics";

describe("WLS_SPECTRAL_PHYSICS/1 — Maxwell, Planck, Einstein & Russell octave layer", () => {
  it("computes exact Maxwell frequency, Planck energy, Einstein unit mass, and Planck-mass identity", () => {
    const nm = packSpectralGap(0, 0n); // 380.0 nm
    const info = computeSpectralWordPhysics(nm);

    expect(info.profile).toBe(WLS_SPECTRAL_PHYSICS_PROFILE);
    expect(info.wavelengthNm).toBe(380);
    expect(info.frequencyHz).toBeCloseTo(C_LIGHT / 380e-9, -5);
    expect(info.photonEnergyJ).toBeCloseTo((H_PLANCK * C_LIGHT) / 380e-9, 30);
    expect(info.equivalentMassKg).toBeCloseTo(H_PLANCK / (C_LIGHT * 380e-9), 45);
    expect(info.unitMassNormalized).toBeCloseTo(REFERENCE_GREEN_NM / 380, 12);
    // Exact identity: Λ / m_P === 2π · ℓ_P / λ
    expect(info.planckMassRatio).toBeCloseTo(info.equivalentMassKg / PLANCK_MASS_KG, 12);
    expect(info.planckMassRatio).toBeCloseTo((2 * Math.PI * PLANCK_LENGTH_M) / 380e-9, 12);
    expect(info.planckLengthTicksFrom380Nm).toBe(0n);
    expect(info.hypercubeIndex51).toBe(0n);
  });

  it("fails closed on NaN, Infinity, and off-grid wavelengths", () => {
    expect(() => computeSpectralWordPhysics(Number.NaN)).toThrow();
    expect(() => computeSpectralWordPhysics(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => computeSpectralWordPhysics(382.5)).toThrow(); // inside [2.0, 3.125) guard band
  });

  it("scales 51-bit wavelengths losslessly across Planck power-of-two octaves with zero bit loss", () => {
    const samples = [
      packSpectralGap(0, 0n),
      packSpectralGap(42, (1n << 44n) - 1n), // across 512 nm ULP boundary
      packSpectralGap(127, 0xabcdef12345n),
    ];

    for (const nm of samples) {
      for (const delta of [-20, -4, -1, 0, 1, 10, 20]) {
        const scaled = scaleWavelengthByOctave(nm, delta);
        const restored = unscaleWavelengthFromOctave(scaled.scaledWavelengthNm, delta);
        expect(restored).toBe(nm); // exact IEEE-754 identity, zero rounding
      }
    }

    expect(scaleWavelengthByOctave(samples[0], 0).bandLabel).toBe("visible");
    expect(scaleWavelengthByOctave(samples[0], -4).bandLabel).toBe("ultraviolet");
    expect(scaleWavelengthByOctave(samples[0], 4).bandLabel).toBe("infrared");
    expect(scaleWavelengthByOctave(samples[0], 14).bandLabel).toBe("microwave-thz");
    expect(scaleWavelengthByOctave(samples[0], 24).bandLabel).toBe("radio");
  });

  it("maps 128 CE bins symmetrically across 8 Russell harmonic tones and reflects cleanly", () => {
    expect(getRussellHarmonicPosition(0)).toMatchObject({
      toneIndex: 0,
      signedPhase: 0,
      role: "equilibrium",
      mirrorBin: 0,
    });
    expect(getRussellHarmonicPosition(16)).toMatchObject({
      toneIndex: 1,
      signedPhase: 1,
      role: "compression",
      mirrorBin: 112, // tone 7, subIndex 0
    });
    expect(getRussellHarmonicPosition(64)).toMatchObject({
      toneIndex: 4,
      signedPhase: 4,
      role: "amplitude_peak",
      mirrorBin: 64,
    });

    const nm = packSpectralGap(20, 0x123456789abn);
    const mirrored = hypercubeMirrorWavelength(nm);
    expect(hypercubeMirrorWavelength(mirrored)).toBe(nm);
  });

  it("computes exact O(1) Q51 hypercube Hamming distances", () => {
    const a = packSpectralGap(10, 0b10101n);
    const b = packSpectralGap(10, 0b10100n); // 1 bit flipped
    const c = packSpectralGap(11, 0b10101n); // 1 bin bit flipped
    expect(hypercubeDistance51(a, a)).toBe(0);
    expect(hypercubeDistance51(a, b)).toBe(1);
    expect(hypercubeDistance51(a, c)).toBe(1);
    expect(hypercubeDistance51(b, c)).toBe(2);
  });

  it("computes WGM cavity radius and OAM null-core radius from wave geometry", () => {
    expect(computeWgmCavityRadiusM(500, 1)).toBeCloseTo(500e-9 / (2 * Math.PI), 15);
    expect(computeOamNullCoreRadiusM(500, -5)).toBeCloseTo((5 * 500e-9) / (2 * Math.PI), 15);
  });

  it("computes additive LaneFrame unit mass and verifies exact quantum conservation", () => {
    const frameA = encodeLaneTextFrame(1, "Maxwell + Planck + Russell");
    const frameB = encodeLaneTextFrame(1, "Maxwell + Planck + Russell");
    const frameC = encodeLaneTextFrame(1, "Maxwell + Planck + altered");

    const physA = computeLaneFramePhysics(frameA);
    const physB = computeLaneFramePhysics(frameB);
    const physC = computeLaneFramePhysics(frameC);

    expect(physA.wordCount).toBe(frameA.wavelengths.length);
    expect(physA.totalUnitMassNormalized).toBeGreaterThan(0);
    expect(physA.toneCounts.reduce((acc, n) => acc + n, 0)).toBe(physA.wordCount);

    expect(verifyFrameMassConservation(physA, physB).conserved).toBe(true);
    expect(verifyFrameMassConservation(physA, physC).conserved).toBe(false);
  });
});

describe("Q51 Bridge #3 — Sub-manifold period/group capability registry", () => {
  it("bijectively partitions all 128 CE bins into 8 periods × 16 groups aligned with Russell tones and 16 lanes", () => {
    expect(Q51_SUBMANIFOLD_TABLE).toHaveLength(CE_ENTRIES);
    expect(Q51_LANE_MANIFOLD_TABLE).toHaveLength(16);

    for (let bin = 0; bin < CE_ENTRIES; bin++) {
      const cell = getQ51SubManifoldCell(bin);
      expect(cell.bin).toBe(bin);
      expect((cell.period << 4) | cell.group).toBe(bin);
      expect(cell.laneId).toBe(bin >>> 3);
      expect(cell.subBin).toBe(bin & 7);
      expect(cell.period).toBe(getRussellHarmonicPosition(bin).toneIndex);
      expect(cell.capabilityMask).toBe(getQ51BinCapabilityMask(bin));
      expect(cell.capabilityMask).toBe(getQ51LaneCapabilityMask(cell.laneId));
    }

    for (let laneId = 0; laneId < 16; laneId++) {
      const entry = getQ51LaneManifoldEntry(laneId);
      expect(entry.laneId).toBe(laneId);
      expect(entry.binStart).toBe(laneId * 8);
      expect(entry.binEnd).toBe(laneId * 8 + 7);
      expect(entry.period).toBe(laneId >>> 1);
    }
  });

  it("enforces exact O(1) capability bitmasks across active, ledger-gated, key-control, extended, and reserved lanes", () => {
    // Lane 0: KEY_CONTROL
    expect(
      hasQ51LaneCapability(
        HUB_LANE_IDS.KEY_CONTROL,
        Q51_CAPABILITY_BITS.ACTIVE | Q51_CAPABILITY_BITS.KEY_CONTROL | Q51_CAPABILITY_BITS.HEARTBEAT_VACUUM,
      ),
    ).toBe(true);
    expect(hasQ51LaneCapability(HUB_LANE_IDS.KEY_CONTROL, Q51_CAPABILITY_BITS.TEXT_PAYLOAD)).toBe(false);

    // Lanes 1..4: text-capable active lanes
    for (const laneId of [1, 2, 3, 4]) {
      expect(
        hasQ51LaneCapability(
          laneId,
          Q51_CAPABILITY_BITS.ACTIVE | Q51_CAPABILITY_BITS.TEXT_PAYLOAD | Q51_CAPABILITY_BITS.ADAPTIVE_CHANNEL,
        ),
      ).toBe(true);
      expect(hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.LEDGER_GATED)).toBe(false);
    }

    // Lane 5: FINANCIAL_RECEIPT (ledger-gated text lane)
    expect(
      hasQ51LaneCapability(
        HUB_LANE_IDS.FINANCIAL_RECEIPT,
        Q51_CAPABILITY_BITS.ACTIVE | Q51_CAPABILITY_BITS.TEXT_PAYLOAD | Q51_CAPABILITY_BITS.LEDGER_GATED,
      ),
    ).toBe(true);

    // Lanes 6..14: reserved quarantine band (fail closed on ACTIVE)
    for (let laneId = 6; laneId <= 14; laneId++) {
      expect(hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.QUARANTINE_RESERVED)).toBe(true);
      expect(hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
      expect(hasQ51LaneCapability(laneId, Q51_CAPABILITY_BITS.TEXT_PAYLOAD)).toBe(false);
      expect(hasQ51BinCapability(laneId * 8, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
    }

    // Lane 15: EXTENDED_LANE
    expect(
      hasQ51LaneCapability(
        HUB_LANE_IDS.EXTENDED_LANE,
        Q51_CAPABILITY_BITS.ACTIVE | Q51_CAPABILITY_BITS.EXTENDED_ESCAPE,
      ),
    ).toBe(true);
    expect(hasQ51LaneCapability(HUB_LANE_IDS.EXTENDED_LANE, Q51_CAPABILITY_BITS.TEXT_PAYLOAD)).toBe(false);

    // Fail-closed on invalid lanes, bins, and masks
    expect(hasQ51LaneCapability(-1, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
    expect(hasQ51LaneCapability(16, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
    expect(hasQ51LaneCapability(1.5, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
    expect(hasQ51LaneCapability(1, 0)).toBe(false);
    expect(hasQ51LaneCapability(1, -1)).toBe(false);
    expect(hasQ51BinCapability(128, Q51_CAPABILITY_BITS.ACTIVE)).toBe(false);
    expect(() => getQ51SubManifoldCell(128)).toThrow();
    expect(() => getQ51LaneManifoldEntry(16)).toThrow();
  });
});

describe("Q51 Bridge #2 — Noise-floor gate & fixed zero-gap vacuum heartbeat", () => {
  it("emits exact gapValue = 0 vacuum heartbeat wavelengths for every active lane and fails closed on reserved lanes", () => {
    expect(VACUUM_HEARTBEAT_GAP_VALUE).toBe(0n);

    for (const laneId of Object.values(HUB_LANE_IDS)) {
      const hb = createVacuumHeartbeatWavelength(laneId);
      expect(hb).toBe(CE_TABLE[laneId << 3]);
      expect(isVacuumHeartbeatWavelength(hb)).toBe(true);
      expect(isVacuumHeartbeatWavelength(hb, laneId)).toBe(true);

      const unpackedV1 = unpackSpectralGap(hb);
      expect(unpackedV1.bin).toBe(laneId << 3);
      expect(unpackedV1.gapValue).toBe(0n);

      const unpackedV2 = unpackHubWavelength(hb);
      expect(unpackedV2.laneId).toBe(laneId);
      expect(unpackedV2.data41).toBe(0n);
      expect(unpackedV2.correctedBitPosition).toBeNull();
    }

    const nonZeroWord = packHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 1n);
    expect(isVacuumHeartbeatWavelength(nonZeroWord)).toBe(false);
    expect(
      isVacuumHeartbeatWavelength(
        createVacuumHeartbeatWavelength(HUB_LANE_IDS.DIRECT_MESSAGING),
        HUB_LANE_IDS.WAVE_VAULT,
      ),
    ).toBe(false);
    expect(isVacuumHeartbeatWavelength(Number.NaN)).toBe(false);
    expect(() => createVacuumHeartbeatWavelength(7 as never)).toThrow();
  });

  it("gates empty, all-zero, and below-entropy payloads without allocating parity or storage", () => {
    const empty = evaluatePayloadNoiseFloor(new Uint8Array(0), {
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
    });
    expect(empty.profile).toBe(Q51_NOISE_FLOOR_PROFILE);
    expect(empty.admitted).toBe(false);
    expect(empty.reason).toBe("EMPTY_FRAME");
    expect(empty.allocateParity).toBe(false);
    expect(empty.allocateStorage).toBe(false);
    expect(empty.heartbeatWavelength).toBe(createVacuumHeartbeatWavelength(HUB_LANE_IDS.P2P_FILE_SHARING));

    const zeros = evaluatePayloadNoiseFloor(new Uint8Array(64), {
      laneId: HUB_LANE_IDS.DIRECT_MESSAGING,
    });
    expect(zeros.admitted).toBe(false);
    expect(zeros.reason).toBe("ZERO_INFORMATION");
    expect(zeros.allocateParity).toBe(false);
    expect(zeros.allocateStorage).toBe(false);
    expect(zeros.shannonEntropyBits).toBe(0);
    expect(zeros.heartbeatWavelength).toBe(createVacuumHeartbeatWavelength(HUB_LANE_IDS.DIRECT_MESSAGING));

    // Single non-zero byte passes by default (minEntropySampleLength = 2)
    const singleByte = evaluatePayloadNoiseFloor(Uint8Array.of(0x41));
    expect(singleByte.admitted).toBe(true);
    expect(singleByte.allocateParity).toBe(true);
    expect(singleByte.allocateStorage).toBe(true);

    // Repetitive constant non-zero payload is gated when minEntropyBits > 0
    const constantNoise = evaluatePayloadNoiseFloor(Uint8Array.of(0xaa, 0xaa, 0xaa, 0xaa), {
      laneId: HUB_LANE_IDS.PRIVATE_CALL_STREAM,
      minEntropyBits: 0.5,
    });
    expect(constantNoise.admitted).toBe(false);
    expect(constantNoise.reason).toBe("BELOW_ENTROPY_FLOOR");
    expect(constantNoise.allocateParity).toBe(false);
    expect(constantNoise.allocateStorage).toBe(false);
    expect(constantNoise.shannonEntropyBits).toBe(0);

    // 4 equiprobable distinct bytes have exact Shannon entropy = 2.0 bits/byte
    const uniform4 = evaluatePayloadNoiseFloor(Uint8Array.of(0, 1, 2, 3), {
      minEntropyBits: 1.5,
    });
    expect(uniform4.admitted).toBe(true);
    expect(uniform4.reason).toBe("ADMITTED");
    expect(uniform4.allocateParity).toBe(true);
    expect(uniform4.allocateStorage).toBe(true);
    expect(uniform4.shannonEntropyBits).toBeCloseTo(2.0, 12);
    expect(uniform4.heartbeatWavelength).toBeNull();

    // Fail-closed on invalid options
    expect(() => evaluatePayloadNoiseFloor(Uint8Array.of(1), { minEntropyBits: -0.1 })).toThrow();
    expect(() => evaluatePayloadNoiseFloor(Uint8Array.of(1), { minEntropyBits: 9 })).toThrow();
    expect(() => evaluatePayloadNoiseFloor(Uint8Array.of(1), { laneId: 7 as never })).toThrow();
  });

  it("gates empty and all-vacuum-heartbeat wavelength frames and fails closed on malformed wavelengths", () => {
    const hb = createVacuumHeartbeatWavelength(HUB_LANE_IDS.DIRECT_MESSAGING);
    const emptyRes = evaluateWavelengthNoiseFloor([], { laneId: HUB_LANE_IDS.DIRECT_MESSAGING });
    expect(emptyRes.admitted).toBe(false);
    expect(emptyRes.reason).toBe("EMPTY_FRAME");
    expect(emptyRes.allocateParity).toBe(false);

    const idleRes = evaluateWavelengthNoiseFloor(new Float64Array([hb, hb, hb]), {
      laneId: HUB_LANE_IDS.DIRECT_MESSAGING,
    });
    expect(idleRes.admitted).toBe(false);
    expect(idleRes.reason).toBe("ZERO_INFORMATION");
    expect(idleRes.allocateParity).toBe(false);
    expect(idleRes.allocateStorage).toBe(false);
    expect(idleRes.heartbeatWavelength).toBe(hb);

    const realFrame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Kia ora");
    const admitted = evaluateWavelengthNoiseFloor(realFrame.wavelengths, { minEntropyBits: 1.0 });
    expect(admitted.admitted).toBe(true);
    expect(admitted.allocateParity).toBe(true);
    expect(admitted.allocateStorage).toBe(true);

    expect(() => evaluateWavelengthNoiseFloor([382.5])).toThrow();
    expect(() => evaluateWavelengthNoiseFloor([Number.NaN])).toThrow();
  });
});

describe("Q51 Bridge #18 — O(1) structural pre-filter ahead of SHA-256 / ML-DSA-65", () => {
  function flipWordBits(nm: number, ...bitPositions0Based: number[]): number {
    const unpacked = unpackSpectralGap(nm);
    let bits51 = (BigInt(unpacked.bin) << 44n) | unpacked.gapValue;
    for (const pos of bitPositions0Based) {
      bits51 ^= 1n << BigInt(pos);
    }
    return pack51BitsToWavelength(bits51);
  }

  it("validates single Q51 words in O(1) and rejects off-grid, reserved, bad-syndrome, and mismatched words", () => {
    const valid = packHubWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, 0x123456n);
    const ok = prefilterQ51Word(valid, {
      expectedLaneId: HUB_LANE_IDS.DIRECT_MESSAGING,
      requiredCapabilityMask: Q51_CAPABILITY_BITS.TEXT_PAYLOAD,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.profile).toBe(Q51_PREFILTER_PROFILE);
      expect(ok.laneId).toBe(HUB_LANE_IDS.DIRECT_MESSAGING);
      expect(ok.syndrome).toBe(0);
      expect(ok.discreteQuantumWeight).toBe(CE_ENTRIES - ok.bin);
      expect(ok.cryptoVerificationRequired).toBe(true);
    }

    // Single-bit flip inside codeword (bit 0 -> syndrome 1): allowed when repair enabled, rejected when strict
    const oneBitFlipped = flipWordBits(valid, 0);
    const repairedOk = prefilterQ51Word(oneBitFlipped, { allowSingleBitRepair: true });
    expect(repairedOk.ok).toBe(true);
    if (repairedOk.ok) expect(repairedOk.syndrome).toBe(1);

    const strictReject = prefilterQ51Word(oneBitFlipped, { allowSingleBitRepair: false });
    expect(strictReject.ok).toBe(false);
    if (!strictReject.ok) expect(strictReject.reason).toBe("BAD_HAMMING_SYNDROME");

    // Multi-bit flip yielding syndrome > 47: flipping 1-based positions 32 (bit 31) and 16 (bit 15) gives syndrome 48
    const badSyndrome = flipWordBits(valid, 31, 15);
    const multiBitReject = prefilterQ51Word(badSyndrome);
    expect(multiBitReject.ok).toBe(false);
    if (!multiBitReject.ok) {
      expect(multiBitReject.reason).toBe("BAD_HAMMING_SYNDROME");
      expect(multiBitReject.syndrome).toBe(48);
    }

    // Off-grid, non-finite, reserved lane, lane mismatch, capability mismatch, vacuum heartbeat
    expect(prefilterQ51Word(Number.NaN)).toMatchObject({ ok: false, reason: "NON_FINITE_OR_OUT_OF_RANGE" });
    expect(prefilterQ51Word(379.9)).toMatchObject({ ok: false, reason: "NON_FINITE_OR_OUT_OF_RANGE" });
    expect(prefilterQ51Word(382.5)).toMatchObject({ ok: false, reason: "OFF_GRID_WAVELENGTH" });
    expect(prefilterQ51Word(packSpectralGap(7 * 8, 0n))).toMatchObject({ ok: false, reason: "RESERVED_LANE" });
    expect(prefilterQ51Word(valid, { expectedLaneId: HUB_LANE_IDS.WAVE_VAULT })).toMatchObject({
      ok: false,
      reason: "LANE_MISMATCH",
    });
    expect(
      prefilterQ51Word(packHubWavelength(HUB_LANE_IDS.KEY_CONTROL, 1n), {
        requiredCapabilityMask: Q51_CAPABILITY_BITS.TEXT_PAYLOAD,
      }),
    ).toMatchObject({ ok: false, reason: "CAPABILITY_MISMATCH" });
    expect(
      prefilterQ51Word(createVacuumHeartbeatWavelength(HUB_LANE_IDS.DIRECT_MESSAGING), {
        rejectVacuumHeartbeat: true,
      }),
    ).toMatchObject({ ok: false, reason: "BELOW_NOISE_FLOOR" });
  });

  it("pre-filters frames with exact integer quantum-weight conservation and skips crypto verification on rejection", async () => {
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Pre-filter before SHA-256");
    const expectedWeight = computeLaneFramePhysics(frame).exactQuantumSum;

    let cryptoCalls = 0;
    const validRun = await runQ51PrefilterBeforeCrypto(
      frame.wavelengths,
      {
        expectedLaneId: HUB_LANE_IDS.DIRECT_MESSAGING,
        requiredCapabilityMask: Q51_CAPABILITY_BITS.TEXT_PAYLOAD,
        expectedQuantumWeightSum: expectedWeight,
        enforceNoiseFloor: true,
      },
      async () => {
        cryptoCalls++;
        return "ml-dsa-65-verified";
      },
    );
    expect(validRun.ok).toBe(true);
    expect(cryptoCalls).toBe(1);
    if (validRun.ok) {
      expect(validRun.stage).toBe("crypto_verified");
      expect(validRun.prefilter.exactQuantumSum).toBe(expectedWeight);
      expect(validRun.prefilter.cryptoVerificationRequired).toBe(true);
      expect(validRun.cryptoResult).toBe("ml-dsa-65-verified");
    }

    // Weight mismatch rejects BEFORE crypto callback runs
    const badWeightRun = await runQ51PrefilterBeforeCrypto(
      frame.wavelengths,
      {
        expectedLaneId: HUB_LANE_IDS.DIRECT_MESSAGING,
        expectedQuantumWeightSum: expectedWeight + 1n,
      },
      () => {
        cryptoCalls++;
        return "should-never-run";
      },
    );
    expect(badWeightRun.ok).toBe(false);
    expect(cryptoCalls).toBe(1); // unchanged — crypto was never invoked
    if (!badWeightRun.ok) {
      expect(badWeightRun.stage).toBe("structural_prefilter");
      expect(badWeightRun.prefilter.reason).toBe("QUANTUM_WEIGHT_MISMATCH");
    }

    // Mixed-lane frame fails fast at the exact bad index
    const mixed = new Float64Array(frame.wavelengths);
    mixed[2] = packHubWavelength(HUB_LANE_IDS.FINANCIAL_RECEIPT, 42n);
    expect(prefilterQ51Frame(mixed)).toMatchObject({
      ok: false,
      reason: "LANE_MISMATCH",
      failedIndex: 2,
    });

    // Empty, invalid type, oversized, all-heartbeat, and excess-repair frames all fail closed
    expect(prefilterQ51Frame([])).toMatchObject({ ok: false, reason: "EMPTY_FRAME" });
    expect(prefilterQ51Frame("not-a-frame")).toMatchObject({ ok: false, reason: "INVALID_FRAME_TYPE" });
    expect(prefilterQ51Frame(frame.wavelengths, { maxLength: 2 })).toMatchObject({
      ok: false,
      reason: "FRAME_TOO_LARGE",
    });
    const hb = createVacuumHeartbeatWavelength(HUB_LANE_IDS.DIRECT_MESSAGING);
    expect(prefilterQ51Frame([hb, hb], { enforceNoiseFloor: true })).toMatchObject({
      ok: false,
      reason: "BELOW_NOISE_FLOOR",
    });

    const twoRepairs = new Float64Array(frame.wavelengths);
    twoRepairs[0] = flipWordBits(twoRepairs[0], 0);
    twoRepairs[1] = flipWordBits(twoRepairs[1], 0);
    expect(prefilterQ51Frame(twoRepairs, { maxCorrectedErrors: 1 })).toMatchObject({
      ok: false,
      reason: "EXCESS_HAMMING_REPAIRS",
    });
  });
});
