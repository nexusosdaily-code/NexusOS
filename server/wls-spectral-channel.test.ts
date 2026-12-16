import { describe, expect, it } from "vitest";
import { packSpectralGap } from "@shared/wls-spectral-gap";
import { HUB_LANE_IDS } from "@shared/wls-spectral-gap-v2";
import { encodeLaneTextFrame, decodeLaneTextFrame } from "@shared/wls-spectral-gap-frames";
import {
  OPTICAL_MEDIA,
  REFERENCE_CHANNEL_CONDITION,
  SPECTRAL_CHANNEL_PROFILE,
  SPEED_OF_LIGHT_MPS,
  SpectralChannelError,
  TemporalWindowGuard,
  compensateChannelDrift,
  decodeAdaptiveChannelFrame,
  deskewTemporalFrames,
  encodeAdaptiveChannelFrame,
  observeThroughChannel,
  recommendAdaptiveResilience,
} from "@shared/wls-spectral-channel";

describe("WLS_SPECTRAL_CHANNEL/1 — Layer 2 (t) + Layer 3 (T, P, v)", () => {
  it("inverts thermal, pressure, and relativistic Doppler drift back to exact 51-bit wavelengths", () => {
    const samples = [
      packSpectralGap(0, 0n),
      packSpectralGap(41, 123456789012n), // just below 512 nm ULP boundary
      packSpectralGap(42, 987654321098n), // at/above 512 nm ULP boundary
      packSpectralGap(127, (1n << 44n) - 1n),
    ];

    const conditions = [
      REFERENCE_CHANNEL_CONDITION,
      { temperatureK: 343.15, pressureKPa: 2500, velocityMps: 7_800, medium: "silica" as const, linkLengthKm: 10 },
      { temperatureK: 263.15, pressureKPa: 400, velocityMps: -12_000, medium: "silicon" as const, linkLengthKm: 0.05 },
      { temperatureK: 293.15, pressureKPa: 0, velocityMps: 30_000, medium: "vacuum" as const, linkLengthKm: 500 },
    ];

    for (const lambda of samples) {
      for (const cond of conditions) {
        const obs = observeThroughChannel(lambda, cond);
        expect(obs.profile).toBe(SPECTRAL_CHANNEL_PROFILE);
        expect(obs.canonicalLambdaNm).toBe(lambda);
        const recovered = compensateChannelDrift(obs.observedLambdaNm, cond);
        expect(recovered.canonicalLambdaNm).toBe(lambda);
        expect(recovered.residualNm).toBeLessThan(1e-11);
      }
    }
  });

  it("models physical signs accurately: heating shifts silica/silicon red, receding motion shifts red, vacuum has zero dispersion", () => {
    const lambda = packSpectralGap(64, 5555n);
    const hotSilicon = observeThroughChannel(lambda, {
      temperatureK: 353.15,
      pressureKPa: 101.325,
      velocityMps: 0,
      medium: "silicon",
      linkLengthKm: 0.01,
    });
    expect(hotSilicon.deltaLambdaThermalNm).toBeGreaterThan(0);
    expect(hotSilicon.observedLambdaNm).toBeGreaterThan(lambda);

    const recedingVacuum = observeThroughChannel(lambda, {
      temperatureK: 293.15,
      pressureKPa: 101.325,
      velocityMps: 15_000,
      medium: "vacuum",
      linkLengthKm: 100,
    });
    expect(recedingVacuum.deltaLambdaThermalNm).toBe(0);
    expect(recedingVacuum.deltaLambdaDopplerNm).toBeGreaterThan(0);
    expect(recedingVacuum.dispersionDelayPs).toBe(0);
    expect(recedingVacuum.birefringencePhaseRad).toBe(0);

    const pressurizedSilica = observeThroughChannel(lambda, {
      temperatureK: 293.15,
      pressureKPa: 5_101.325,
      velocityMps: 0,
      medium: "silica",
      linkLengthKm: 2,
    });
    expect(pressurizedSilica.birefringencePhaseRad).toBeGreaterThan(0);
    expect(OPTICAL_MEDIA.silica.n0).toBeGreaterThan(1);
  });

  it("expands density under clean conditions and contracts density (higher Reed-Solomon parity) under harsh T/P/v stress", () => {
    const clean = recommendAdaptiveResilience(REFERENCE_CHANNEL_CONDITION);
    const harsh = recommendAdaptiveResilience({
      temperatureK: 393.15, // +100 K
      pressureKPa: 5_101.325, // +5 MPa
      velocityMps: 30_000, // 30 km/s
      medium: "silicon",
    });

    expect(clean.mode).toBe("expanded");
    expect(clean.paritySymbols).toBe(2);
    expect(harsh.mode).toBe("contracted");
    expect(harsh.paritySymbols).toBeGreaterThan(clean.paritySymbols);
    expect(harsh.guardBandNm).toBeGreaterThan(clean.guardBandNm);

    // End-to-end adaptive encode/decode: harsh packet survives 5 dropped wavelengths!
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Kia ora NexusOS", "private");
    const nowMs = 1_765_000_000_000;
    const slot = { slotIndex: 3, sequence: 1, emittedAtMs: nowMs, ttlMs: 30_000 };

    const packet = encodeAdaptiveChannelFrame(frame, slot, {
      temperatureK: 393.15,
      pressureKPa: 5_101.325,
      velocityMps: 30_000,
      medium: "silicon",
    }, {
      hilbertCoordinate: { lambdaNm: frame.wavelengths[0], oam: 7, pol: "H", dir: "+k" },
    });

    expect(packet.mode).toBe("contracted");
    expect(packet.parityCount).toBeGreaterThanOrEqual(8);
    expect(packet.hilbertTuple?.oam).toBe(7);

    // Drop 5 entire wavelengths (simulating heavy channel erasures)
    const damaged = [...packet.protectedWavelengths] as (number | null)[];
    damaged[0] = null;
    damaged[2] = null;
    damaged[4] = null;
    damaged[6] = null;
    damaged[8] = null;

    const guard = new TemporalWindowGuard();
    const decoded = decodeAdaptiveChannelFrame(
      { ...packet, protectedWavelengths: damaged as unknown as number[] },
      nowMs + 500,
      { guard },
    );
    expect(decoded.recovery.correctedErasures).toBe(5);
    expect(decodeLaneTextFrame(decoded.frame, HUB_LANE_IDS.DIRECT_MESSAGING).text).toBe("Kia ora NexusOS");

    // Replaying the same sequence on the same guard fails closed!
    expect(() => decodeAdaptiveChannelFrame(packet, nowMs + 600, { guard })).toThrow(SpectralChannelError);
  });

  it("rejects expired frames, future-skewed frames, tampered anchors, and unphysical channel conditions", () => {
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-01", "private");
    const nowMs = 1_765_000_000_000;
    const pkt = encodeAdaptiveChannelFrame(frame, { slotIndex: 0, sequence: 1, emittedAtMs: nowMs, ttlMs: 1_000 });

    // Expired
    expect(() => decodeAdaptiveChannelFrame(pkt, nowMs + 2_000)).toThrow(SpectralChannelError);
    // Future skew
    expect(() => decodeAdaptiveChannelFrame(pkt, nowMs - 20_000)).toThrow(SpectralChannelError);
    // Tampered anchor
    expect(() => decodeAdaptiveChannelFrame({ ...pkt, packetAnchor: "0".repeat(64) }, nowMs + 100)).toThrow(
      SpectralChannelError,
    );
    // Unphysical T <= 0, P < 0, |v| >= c
    expect(() => observeThroughChannel(frame.wavelengths[0], { temperatureK: 0 })).toThrow(SpectralChannelError);
    expect(() => observeThroughChannel(frame.wavelengths[0], { pressureKPa: -1 })).toThrow(SpectralChannelError);
    expect(() => observeThroughChannel(frame.wavelengths[0], { velocityMps: SPEED_OF_LIGHT_MPS })).toThrow(
      SpectralChannelError,
    );
  });

  it("deskews out-of-order temporal frames while dropping expired and duplicate frames", () => {
    const nowMs = 1_765_000_010_000;
    const items = [
      { id: "late-seq2", slot: { slotIndex: 1, sequence: 2, emittedAtMs: nowMs - 100, ttlMs: 10_000 } },
      { id: "expired", slot: { slotIndex: 0, sequence: 0, emittedAtMs: nowMs - 20_000, ttlMs: 5_000 } },
      { id: "dup-seq2", slot: { slotIndex: 1, sequence: 2, emittedAtMs: nowMs - 90, ttlMs: 10_000 } },
      { id: "early-seq1", slot: { slotIndex: 1, sequence: 1, emittedAtMs: nowMs - 400, ttlMs: 10_000 } },
      { id: "slot0-seq1", slot: { slotIndex: 0, sequence: 1, emittedAtMs: nowMs - 700, ttlMs: 10_000 } },
    ];

    const res = deskewTemporalFrames(items, nowMs);
    expect(res.ordered.map((x) => x.id)).toEqual(["slot0-seq1", "early-seq1", "late-seq2"]);
    expect(res.droppedExpired).toBe(1);
    expect(res.droppedDuplicates).toBe(1);
    expect(res.maxSkewMs).toBe(600);
  });
});
