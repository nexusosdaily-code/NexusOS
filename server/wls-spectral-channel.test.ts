import { describe, expect, it } from "vitest";
import { packSpectralGap } from "@shared/wls-spectral-gap";
import { HUB_LANE_IDS } from "@shared/wls-spectral-gap-v2";
import { encodeLaneTextFrame, decodeLaneTextFrame } from "@shared/wls-spectral-gap-frames";
import {
  COMB_BUFFER_BUDGET_PROFILE,
  COHERENCE_BOUND_PROFILE,
  CombLaneBufferBudget,
  ConservedLaneQueue,
  OPTICAL_MEDIA,
  QUARANTINE_LANE_IDS,
  QUARANTINE_LANE_MAX,
  QUARANTINE_LANE_MIN,
  QUEUE_CONSERVATION_PROFILE,
  QuarantineBandRouter,
  REFERENCE_CHANNEL_CONDITION,
  RetryStormCircuitBreaker,
  SPECTRAL_CHANNEL_PROFILE,
  SPEED_OF_LIGHT_MPS,
  STORM_BREAKER_PROFILE,
  SpectralChannelError,
  TemporalWindowGuard,
  advanceAdaptivePacketPathPhase,
  assertFreshPeerTelemetry,
  assertSessionCoherenceBound,
  checkPeerTelemetryCoherence,
  compensateChannelDrift,
  computeCombBufferCapacity,
  computeRepulsiveRetryDelayMs,
  computeRetryStormAmplification,
  createPathHistoryPhase,
  decodeAdaptiveChannelFrame,
  deskewTemporalFrames,
  encodeAdaptiveChannelFrame,
  isQuarantineLaneId,
  observeThroughChannel,
  recommendAdaptiveResilience,
  recordPathHop,
  scheduleAntiHerdReconnectBatch,
  selectQuarantineLane,
  validateSessionCoherenceBound,
  verifyQueueConservation,
} from "@shared/wls-spectral-channel";
import { validateLaneCapabilityTier } from "@shared/wls-spectral-lane-typecheck";
import {
  compileWlsSpectralGap,
  runWlsSpectralGap,
} from "@shared/wls-spectral-gap-runtime";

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

  it("exposes spectral_channel.* natively inside WLS-CORE-GAP/1 WavelengthScript programs", () => {
    const source = `WLS-CORE-GAP/1
channel f := spectral_gap.encode_text(1, "WLS", "private")
channel cond := { temperatureK: 373.15, pressureKPa: 3000, velocityMps: 15000, medium: "silicon", linkLengthKm: 0.1 }
channel policy := spectral_channel.recommend_parity(cond)
channel slot := { slotIndex: 2, sequence: 7, emittedAtMs: 1765000000000, ttlMs: 10000 }
channel pkt := spectral_channel.adaptive_encode(f, slot, cond)
channel dec := spectral_channel.adaptive_decode(pkt, 1765000000250)
channel outText := spectral_gap.decode_text(dec.frame, 1)
channel w0 := spectral_gap.pack(64, 12345)
channel obs := spectral_channel.observe(w0, cond)
channel comp := spectral_channel.compensate(obs.observedLambdaNm, cond)
collapse { mode: policy.mode, parity: policy.paritySymbols, text: outText, exact: comp.canonicalLambdaNm == w0 }
`;
    const compiled = compileWlsSpectralGap(source);
    const { vm } = runWlsSpectralGap(compiled);
    expect(vm.error).toBeNull();
    expect(vm.result).toMatchObject({
      mode: "contracted",
      text: "WLS",
      exact: true,
    });
    expect((vm.result as Record<string, number>).parity).toBeGreaterThan(2);
  });

  it("accumulates and validates deterministic hop/retry path-history phase without mutating 51-bit wavelengths (#14)", () => {
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "Path phase check", "private");
    const nowMs = 1_765_000_050_000;
    const slot = { slotIndex: 4, sequence: 9, emittedAtMs: nowMs, ttlMs: 30_000 };

    const initial = encodeAdaptiveChannelFrame(frame, slot, REFERENCE_CHANNEL_CONDITION, {
      pathPhase: { directHops: 1, turnRelayHops: 0, retryCount: 0 },
    });
    const afterRelay = advanceAdaptivePacketPathPhase(initial, "turn_relay");
    const afterRetry = advanceAdaptivePacketPathPhase(afterRelay, "retry");

    // 51-bit protected wavelengths and packetAnchor are bit-for-bit invariant across hops/retries
    expect(afterRetry.protectedWavelengths).toEqual(initial.protectedWavelengths);
    expect(afterRetry.packetAnchor).toBe(initial.packetAnchor);
    expect(afterRetry.pathPhase).toEqual(
      recordPathHop(recordPathHop(createPathHistoryPhase({ directHops: 1 }), "turn_relay"), "retry"),
    );
    expect(afterRetry.pathPhase!.freshnessWeight).toBeLessThan(afterRelay.pathPhase!.freshnessWeight);
    expect(afterRelay.pathPhase!.freshnessWeight).toBeLessThan(initial.pathPhase!.freshnessWeight);

    // Decodes cleanly and preserves verified pathPhase
    const decoded = decodeAdaptiveChannelFrame(afterRetry, nowMs + 100);
    expect(decoded.pathPhase).toEqual(afterRetry.pathPhase);
    expect(decodeLaneTextFrame(decoded.frame, HUB_LANE_IDS.P2P_FILE_SHARING).text).toBe("Path phase check");

    // Fails closed on negative hop counts or tampered freshnessWeight/phaseAngleRad
    expect(() => createPathHistoryPhase({ retryCount: -1 })).toThrow(SpectralChannelError);
    expect(() =>
      decodeAdaptiveChannelFrame(
        {
          ...afterRetry,
          pathPhase: { ...afterRetry.pathPhase!, freshnessWeight: 1 },
        },
        nowMs + 100,
      ),
    ).toThrow(SpectralChannelError);
  });
});

describe("Phase 5 — Staleness Bounds (#26), Buffer Caps (#27), Quarantine & Anti-Herd (#30), Queue Conservation (#32) & Storm Breaker (#37)", () => {
  it("enforces the T2 <= 2*T1 session coherence bound and rejects stale peer telemetry or expired routes (#26)", () => {
    const sessionStart = 1_765_100_000_000;
    const sessionTtlMs = 30_000; // T1 = 30s

    // Fresh telemetry within T2 <= 2*T1 and within active session
    const ok = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 20_000 },
      sessionStart + 5_000,
      sessionStart + 10_000,
    );
    expect(ok.profile).toBe(COHERENCE_BOUND_PROFILE);
    expect(ok.valid).toBe(true);
    expect(ok.remainingMs).toBe(15_000);
    expect(ok.coherenceRatio).toBeCloseTo(20_000 / 30_000, 5);

    // Exact boundary T2 = 2*T1 is valid while session is still live
    const atBoundary = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 60_000 },
      sessionStart,
      sessionStart + 15_000,
    );
    expect(atBoundary.valid).toBe(true);
    expect(atBoundary.effectiveExpiresAtMs).toBe(sessionStart + sessionTtlMs);

    // Violating T2 > 2*T1 fails closed with COHERENCE_BOUND_VIOLATION
    const overBound = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 60_001 },
      sessionStart,
      sessionStart + 1_000,
    );
    expect(overBound.valid).toBe(false);
    expect(overBound.reason).toBe("T2_EXCEEDS_2T1");
    expect(() =>
      assertSessionCoherenceBound(
        { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 60_001 },
        sessionStart,
        sessionStart + 1_000,
      ),
    ).toThrow(SpectralChannelError);

    // Attempting to bypass T2 <= 2*T1 with maxRatio > 2 is rejected
    const bypass = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 60_001, maxRatio: 3 },
      sessionStart,
      sessionStart + 1_000,
    );
    expect(bypass.valid).toBe(false);
    expect(bypass.reason).toBe("INVALID_WINDOW");

    // Expired session rejects peer telemetry even if telemetry TTL hasn't elapsed
    const expiredSession = checkPeerTelemetryCoherence(
      { sampledAtMs: sessionStart + 25_000 },
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 20_000 },
      sessionStart + 35_000,
    );
    expect(expiredSession.fresh).toBe(false);
    expect(expiredSession.reason).toBe("SESSION_EXPIRED");
    expect(() =>
      assertFreshPeerTelemetry(
        { sampledAtMs: sessionStart + 25_000 },
        { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 20_000 },
        sessionStart + 35_000,
      ),
    ).toThrow(/SESSION_EXPIRED/);

    // Expired telemetry TTL inside live session rejects as TELEMETRY_EXPIRED
    const staleTelemetry = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 5_000 },
      sessionStart + 1_000,
      sessionStart + 7_000,
    );
    expect(staleTelemetry.valid).toBe(false);
    expect(staleTelemetry.reason).toBe("TELEMETRY_EXPIRED");

    // Future-skewed telemetry rejects as FUTURE_SKEW
    const skewed = validateSessionCoherenceBound(
      { sessionStartedAtMs: sessionStart, sessionTtlMs, telemetryTtlMs: 10_000 },
      sessionStart + 20_000,
      sessionStart + 5_000,
    );
    expect(skewed.valid).toBe(false);
    expect(skewed.reason).toBe("FUTURE_SKEW");

    // Integrated into decodeAdaptiveChannelFrame: packet with ttlMs > 2*sessionTtlMs fails closed
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Coherence check", "private");
    const overPkt = encodeAdaptiveChannelFrame(frame, {
      slotIndex: 1,
      sequence: 1,
      emittedAtMs: sessionStart,
      ttlMs: 65_000,
    });
    expect(() =>
      decodeAdaptiveChannelFrame(overPkt, sessionStart + 1_000, {
        sessionCoherence: { sessionStartedAtMs: sessionStart, sessionTtlMs },
      }),
    ).toThrow(SpectralChannelError);
  });

  it("caps concurrent messaging, P2P file, and livestream buffers with deterministic comb budgets M = floor(RAM / slice) (#27)", () => {
    // M = floor(200_000 / 16_384) = 12 slices
    expect(computeCombBufferCapacity(200_000, 16_384)).toBe(12);
    expect(() => computeCombBufferCapacity(1_024, 16_384)).toThrow(SpectralChannelError);
    expect(() => computeCombBufferCapacity(0, 16_384)).toThrow(SpectralChannelError);

    const budget = new CombLaneBufferBudget({
      ramBudgetBytes: 12 * 16_384, // M = 12
      sliceSizeBytes: 16_384,
      laneMaxSlices: {
        [HUB_LANE_IDS.DIRECT_MESSAGING]: 4,
        [HUB_LANE_IDS.P2P_FILE_SHARING]: 5,
        [HUB_LANE_IDS.PRIVATE_CALL_STREAM]: 4,
      },
    });
    expect(budget.capacitySlices).toBe(12);

    // Fill P2P file lane up to its 5-slice cap (2 items: 3 slices + 2 slices)
    const p2p1 = budget.allocate(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-0", 40_000); // ceil(40000/16384) = 3
    const p2p2 = budget.allocate(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-1", 32_768); // 2
    expect(p2p1.slicesUsed).toBe(3);
    expect(p2p2.slicesUsed).toBe(2);

    // P2P lane cannot exceed its 5-slice cap and cannot starve Messaging or Livestream
    const p2pOverflow = budget.tryAllocate(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-2", 16_384);
    expect(p2pOverflow.ok).toBe(false);
    expect(p2pOverflow.reason).toBe("LANE_CAP_EXCEEDED");
    expect(() => budget.allocate(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-2", 16_384)).toThrow(SpectralChannelError);

    // Messaging (4 slices) and Livestream (3 slices) still succeed cleanly within M = 12
    budget.allocate(HUB_LANE_IDS.DIRECT_MESSAGING, "msg-batch", 65_536); // 4 slices
    budget.allocate(HUB_LANE_IDS.PRIVATE_CALL_STREAM, "video-gop", 49_152); // 3 slices
    expect(budget.usedSlices).toBe(12);
    expect(budget.availableSlices).toBe(0);

    // Global budget M = 12 is now full; even a lane below its individual cap fails closed
    const globalOverflow = budget.tryAllocate(HUB_LANE_IDS.PRIVATE_CALL_STREAM, "video-extra", 16_384);
    expect(globalOverflow.ok).toBe(false);
    expect(globalOverflow.reason).toBe("GLOBAL_BUDGET_EXCEEDED");

    // Releasing P2P chunk-0 frees 3 comb slices deterministically
    expect(budget.release(HUB_LANE_IDS.P2P_FILE_SHARING, "chunk-0")).toBe(true);
    expect(budget.usedSlices).toBe(9);
    expect(budget.availableSlices).toBe(3);
    const snap = budget.snapshot();
    expect(snap.profile).toBe(COMB_BUFFER_BUDGET_PROFILE);
    expect(snap.lanes[HUB_LANE_IDS.DIRECT_MESSAGING].slices).toBe(4);
    expect(snap.lanes[HUB_LANE_IDS.P2P_FILE_SHARING].slices).toBe(2);
    expect(snap.lanes[HUB_LANE_IDS.PRIVATE_CALL_STREAM].slices).toBe(3);
  });

  it("routes malformed/replay-suspect frames into reserved quarantine lanes (6..14) and spreads reconnect timers with repulsive spacing (#30)", () => {
    // Quarantine lanes 6..14 are strictly disjoint from active lanes 0..5, 15
    for (let lane = QUARANTINE_LANE_MIN; lane <= QUARANTINE_LANE_MAX; lane++) {
      expect(isQuarantineLaneId(lane)).toBe(true);
      expect(validateLaneCapabilityTier(lane).ok).toBe(false);
      expect(validateLaneCapabilityTier(lane).code).toBe("RESERVED_LANE");
    }
    expect(isQuarantineLaneId(HUB_LANE_IDS.DIRECT_MESSAGING)).toBe(false);
    expect(isQuarantineLaneId(HUB_LANE_IDS.EXTENDED_LANE)).toBe(false);
    expect(selectQuarantineLane("replay_suspect")).toBe(QUARANTINE_LANE_IDS.REPLAY_SUSPECT);
    expect(selectQuarantineLane("malformed_frame")).toBe(QUARANTINE_LANE_IDS.MALFORMED_FRAME);

    // End-to-end quarantine routing on decodeAdaptiveChannelFrame failures
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "audit-me", "private");
    const nowMs = 1_765_200_000_000;
    const pkt = encodeAdaptiveChannelFrame(frame, {
      slotIndex: 0,
      sequence: 1,
      emittedAtMs: nowMs,
      ttlMs: 10_000,
    });
    const guard = new TemporalWindowGuard();
    const quarantine = new QuarantineBandRouter({ maxEntries: 8 });

    // First decode succeeds; zero quarantined
    decodeAdaptiveChannelFrame(pkt, nowMs + 100, { guard, quarantine });
    expect(quarantine.size).toBe(0);

    // 1. Replay suspect -> routed to Lane 7 (REPLAY_SUSPECT)
    expect(() => decodeAdaptiveChannelFrame(pkt, nowMs + 200, { guard, quarantine })).toThrow(SpectralChannelError);
    // 2. Tampered anchor -> routed to Lane 9 (ANCHOR_MISMATCH)
    expect(() =>
      decodeAdaptiveChannelFrame({ ...pkt, packetAnchor: "f".repeat(64) }, nowMs + 200, { quarantine }),
    ).toThrow(SpectralChannelError);
    // 3. Expired / stale -> routed to Lane 8 (STALE_COHERENCE)
    expect(() => decodeAdaptiveChannelFrame(pkt, nowMs + 50_000, { quarantine })).toThrow(SpectralChannelError);

    expect(quarantine.size).toBe(3);
    expect(quarantine.listByQuarantineLane(QUARANTINE_LANE_IDS.REPLAY_SUSPECT)).toHaveLength(1);
    expect(quarantine.listByQuarantineLane(QUARANTINE_LANE_IDS.ANCHOR_MISMATCH)).toHaveLength(1);
    expect(quarantine.listByQuarantineLane(QUARANTINE_LANE_IDS.STALE_COHERENCE)).toHaveLength(1);
    expect(quarantine.listAll().every((r) => r.payloadDigestHex && r.payloadDigestHex.length === 64)).toBe(true);

    // Anti-thundering-herd repulsive retry spacing: 12 peers reconnecting at the exact same instant
    const peers = Array.from({ length: 12 }, (_, i) => `peer-${i + 1}`);
    const minSep = 250;
    const batch = scheduleAntiHerdReconnectBatch({
      peerIds: peers,
      attempt: 1,
      baseDelayMs: 500,
      maxDelayMs: 10_000,
      minSeparationMs: minSep,
      nowMs,
    });
    expect(batch).toHaveLength(12);
    const sortedTimes = batch.map((b) => b.scheduledAtMs).sort((a, b) => a - b);
    for (let i = 1; i < sortedTimes.length; i++) {
      expect(sortedTimes[i] - sortedTimes[i - 1]).toBeGreaterThanOrEqual(minSep);
    }

    // Deterministic single-peer repulsion when another peer occupies the exact slot
    const first = computeRepulsiveRetryDelayMs({
      peerId: "peer-alpha",
      attempt: 0,
      baseDelayMs: 1_000,
      maxDelayMs: 5_000,
      minSeparationMs: 300,
      nowMs,
    });
    const collided = computeRepulsiveRetryDelayMs({
      peerId: "peer-alpha",
      attempt: 0,
      baseDelayMs: 1_000,
      maxDelayMs: 5_000,
      minSeparationMs: 300,
      nowMs,
      existingScheduledAtMs: [first.scheduledAtMs],
    });
    expect(collided.repulsed).toBe(true);
    expect(Math.abs(collided.scheduledAtMs - first.scheduledAtMs)).toBeGreaterThanOrEqual(300);
  });

  it("enforces canonical queue conservation (created - consumed = in_flight) and rejects double-consumes or leaks (#32)", () => {
    expect(verifyQueueConservation({ created: 10, consumed: 7, inFlight: 3 }).valid).toBe(true);
    expect(verifyQueueConservation({ created: 10, consumed: 11, inFlight: 0 }).reason).toBe("UNDERFLOW");
    expect(verifyQueueConservation({ created: 10, consumed: 7, inFlight: 4 }).reason).toBe("CONSERVATION_MISMATCH");
    expect(verifyQueueConservation({ created: -1, consumed: 0, inFlight: 0 }).reason).toBe("INVALID_COUNTS");

    // Reserved quarantine lanes cannot host active conserved queues
    expect(() => new ConservedLaneQueue(7 as never)).toThrow(SpectralChannelError);

    const queue = new ConservedLaneQueue<string>(HUB_LANE_IDS.P2P_FILE_SHARING, { maxInFlight: 3 });
    expect(queue.create("msg-1", "payload-1")).toMatchObject({
      profile: QUEUE_CONSERVATION_PROFILE,
      created: 1,
      consumed: 0,
      inFlight: 1,
      conserved: true,
    });
    queue.create("msg-2", "payload-2");
    queue.create("msg-3", "payload-3");

    // Overflow beyond maxInFlight fails closed while keeping created - consumed === inFlight
    expect(() => queue.create("msg-4", "payload-4")).toThrow(SpectralChannelError);
    expect(queue.assertConserved()).toMatchObject({ created: 3, consumed: 0, inFlight: 3, conserved: true });

    // Duplicate in-flight ID fails closed
    expect(() => queue.create("msg-1", "dup")).toThrow(SpectralChannelError);

    // Consume msg-1 cleanly
    const consumed1 = queue.consume("msg-1");
    expect(consumed1.item).toBe("payload-1");
    expect(consumed1.snapshot).toMatchObject({ created: 3, consumed: 1, inFlight: 2, conserved: true });

    // Double-consume and re-creation of settled ID both fail closed
    expect(() => queue.consume("msg-1")).toThrow(SpectralChannelError);
    expect(() => queue.create("msg-1", "replay")).toThrow(SpectralChannelError);
    expect(() => queue.consume("unknown-id")).toThrow(SpectralChannelError);
    expect(queue.assertConserved()).toMatchObject({ created: 3, consumed: 1, inFlight: 2, conserved: true });
  });

  it("trips the fail-closed parametric retry-storm circuit breaker before amplification overwhelms peers (#37)", () => {
    expect(computeRetryStormAmplification({ retryRatePerSec: 0, burstDepth: 5 })).toBe(0);
    expect(computeRetryStormAmplification({ retryRatePerSec: 5, burstDepth: 0 })).toBe(0);
    const lowAmp = computeRetryStormAmplification({ retryRatePerSec: 0.5, burstDepth: 2 });
    const highAmp = computeRetryStormAmplification({ retryRatePerSec: 2.0, burstDepth: 6 });
    expect(highAmp).toBeGreaterThan(lowAmp);

    const breaker = new RetryStormCircuitBreaker({
      amplificationCeiling: 2.0,
      windowMs: 5_000,
      cooldownMs: 10_000,
      couplingGain: 1.0,
    });
    const t0 = 1_765_300_000_000;

    // Normal non-retry traffic always passes cleanly
    const fresh = breaker.recordAttempt({ nowMs: t0, isRetry: false });
    expect(fresh.profile).toBe(STORM_BREAKER_PROFILE);
    expect(fresh.allowed).toBe(true);
    expect(fresh.state).toBe("closed");

    // Rapid retry burst trips the circuit breaker fail-closed before exponential storm
    let trippedAt = -1;
    for (let i = 1; i <= 10; i++) {
      const dec = breaker.recordAttempt({ nowMs: t0 + i * 100, isRetry: true });
      if (!dec.allowed) {
        trippedAt = i;
        expect(dec.tripped).toBe(true);
        expect(dec.state).toBe("open");
        expect(dec.reason).toBe("AMPLIFICATION_CEILING_EXCEEDED");
        expect(dec.amplification).toBeGreaterThanOrEqual(2.0);
        break;
      }
    }
    expect(trippedAt).toBeGreaterThan(0);

    // While in cooldown, all attempts fail closed immediately
    const blocked = breaker.recordAttempt({ nowMs: t0 + 2_000, isRetry: false });
    expect(blocked.allowed).toBe(false);
    expect(blocked.state).toBe("open");
    expect(blocked.reason).toBe("CIRCUIT_OPEN");
    expect(blocked.cooldownRemainingMs).toBeGreaterThan(0);
    expect(() => breaker.assertAllowed({ nowMs: t0 + 2_000, isRetry: true })).toThrow(/CIRCUIT_OPEN/);

    // After cooldown expires, a clean non-retry probe transitions half_open -> closed
    const recovered = breaker.recordAttempt({ nowMs: t0 + 20_000, isRetry: false });
    expect(recovered.allowed).toBe(true);
    expect(recovered.state).toBe("closed");

    // Integrated with ConservedLaneQueue: storm trips fail-closed without breaking queue conservation
    const stormBreaker = new RetryStormCircuitBreaker({
      amplificationCeiling: 1.5,
      windowMs: 5_000,
      cooldownMs: 10_000,
      couplingGain: 1.2,
    });
    const queue = new ConservedLaneQueue<string>(HUB_LANE_IDS.DIRECT_MESSAGING, { stormBreaker });
    let stormRejected = false;
    for (let i = 1; i <= 10; i++) {
      try {
        queue.create(`retry-${i}`, `body-${i}`, { nowMs: t0 + i * 50, isRetry: true });
      } catch (err) {
        expect(err).toBeInstanceOf(SpectralChannelError);
        expect((err as SpectralChannelError).code).toBe("RETRY_STORM_OPEN");
        stormRejected = true;
        break;
      }
    }
    expect(stormRejected).toBe(true);
    expect(queue.assertConserved().conserved).toBe(true);
  });

  it("exposes Phase 5 invariants natively inside WLS-CORE-GAP/1 WavelengthScript programs", () => {
    const source = `WLS-CORE-GAP/1
channel win := { sessionStartedAtMs: 1000, sessionTtlMs: 30000, telemetryTtlMs: 20000 }
channel cohOk := spectral_channel.check_coherence(win, 2000, 10000)
channel badWin := { sessionStartedAtMs: 1000, sessionTtlMs: 30000, telemetryTtlMs: 65000 }
channel cohBad := spectral_channel.check_coherence(badWin, 2000, 10000)
channel cap := spectral_channel.comb_capacity(131072, 16384)
channel qLane := spectral_channel.quarantine_lane("replay_suspect")
channel qCheck := spectral_channel.verify_queue(12, 8, 4)
channel qLeak := spectral_channel.verify_queue(12, 8, 5)
channel amp := spectral_channel.storm_amplification(2, 4, 1)
collapse { cohOk: cohOk.valid, cohBadReason: cohBad.reason, cap: cap, qLane: qLane, qOk: qCheck.valid, qLeakReason: qLeak.reason, ampPositive: amp > 1 }
`;
    const compiled = compileWlsSpectralGap(source);
    const { vm } = runWlsSpectralGap(compiled);
    expect(vm.error).toBeNull();
    expect(vm.result).toEqual({
      cohOk: true,
      cohBadReason: "T2_EXCEEDS_2T1",
      cap: 8,
      qLane: 7,
      qOk: true,
      qLeakReason: "CONSERVATION_MISMATCH",
      ampPositive: true,
    });
  });
});
