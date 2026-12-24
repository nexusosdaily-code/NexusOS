// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import {
  BLIND_RELAY_CODING_PROFILE,
  BlindXorRelayNode,
  HERALD_COMMIT_PROFILE,
  P2P_ADAPTIVE_FEC_VERSION,
  P2P_ADAPTIVE_TELEMETRY_PROFILE,
  P2P_BLIND_RELAY_CODING_VERSION,
  P2P_FEC_HEADER_BYTES,
  P2P_HERALD_COMMIT_VERSION,
  P2P_PACING_HIGH_WATER_MAX_BYTES,
  P2P_PACING_HIGH_WATER_MIN_BYTES,
  P2P_PACING_LOW_WATER_MAX_BYTES,
  P2P_PACING_LOW_WATER_MIN_BYTES,
  advancePathHistoryPhase,
  combineBlindRelayChunks,
  computeBogoliubovDispersionThrottle,
  computeHyperbolicStressWeight,
  computePathHistoryPhase,
  computeSmoothDispersionPacing,
  computeUnifiedRoutingPotential,
  createQ51HeraldCommit,
  decodeAdaptiveTelemetryFrame,
  decodeP2PFecStripe,
  encodeAdaptiveTelemetryFrame,
  encodeP2PFecStripes,
  extractWebRtcTelemetry,
  isP2PFecFrame,
  packBlindRelayChunkFrame,
  recommendP2PAdaptiveTelemetry,
  recommendSqueezingLevelForTelemetry,
  recommendTurnRelayAction,
  recoverBlindRelayPeerChunk,
  respondToQ51HeraldCommit,
  telemetryToChannelCondition,
  unpackBlindRelayChunkFrame,
  verifyQ51HeraldAck,
  verifyQ51HeraldCommit,
  type P2PAdaptiveFecState,
  type P2PAdaptiveTelemetrySnapshot,
} from "@shared/p2p-adaptive-telemetry";
import { SpectralResilienceError } from "@shared/wls-spectral-resilience";
import { pack51BitsToWavelength, unpackWavelengthTo51Bits } from "@shared/wls-spectral-gap";
import { P2P_CHUNK_BYTES } from "@shared/p2p-files";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";
import { encodeLaneTextFrame, packLaneWavelength } from "@shared/wls-spectral-gap-frames";
import { HUB_LANE_IDS } from "@shared/wls-spectral-gap-v2";
import { SpectralChannelError, TemporalWindowGuard, recommendAdaptiveResilience } from "@shared/wls-spectral-channel";
import { generatePqDeviceIdentity } from "@shared/wls-pq-envelope";
import {
  attachXWingToIdentity,
  generatePqV2SessionPrekey,
  openPqV2Envelope,
  sealPqV2Envelope,
  toPqV2PublicBundle,
} from "@shared/wls-pq-envelope-v2";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";
import { SessionSockets } from "./session-sockets";
import { registerP2PFileChannel } from "./p2p-file-channel";

describe("WLS_P2P_ADAPTIVE_TELEMETRY/1 — live WebRTC telemetry to adaptive GF(2^41) Reed-Solomon parity", () => {
  it("extracts normalized RTT, packet loss, jitter, queue pressure, and TURN relay flag from W3C RTCStatsReport entries", () => {
    const stats = [
      { id: "cand-l", type: "local-candidate", candidateType: "relay" },
      { id: "cand-r", type: "remote-candidate", candidateType: "srflx" },
      {
        id: "pair-1",
        type: "candidate-pair",
        nominated: true,
        state: "succeeded",
        currentRoundTripTime: 0.142,
        localCandidateId: "cand-l",
        remoteCandidateId: "cand-r",
      },
      {
        id: "rtp-in",
        type: "remote-inbound-rtp",
        packetsLost: 5,
        packetsReceived: 95,
        jitter: 0.028,
      },
    ];

    const telemetry = extractWebRtcTelemetry(stats, 48 * 1024, 1_700_000_000_000);
    expect(telemetry.rttMs).toBe(142);
    expect(telemetry.packetLossRatio).toBe(0.05);
    expect(telemetry.jitterMs).toBe(28);
    expect(telemetry.bufferedAmountBytes).toBe(48 * 1024);
    expect(telemetry.relayUsed).toBe(true);
    expect(telemetry.sampledAtMs).toBe(1_700_000_000_000);
  });

  it("fails safe to zeroed defaults on empty or non-finite stats entries", () => {
    const badStats = [
      { type: "candidate-pair", nominated: true, currentRoundTripTime: Number.NaN },
      { type: "inbound-rtp", packetsLost: -5, packetsReceived: Number.POSITIVE_INFINITY, jitter: Number.NaN },
    ];
    const telemetry = extractWebRtcTelemetry(badStats, Number.NaN, 12345);
    expect(telemetry.rttMs).toBe(0);
    expect(telemetry.packetLossRatio).toBe(0);
    expect(telemetry.jitterMs).toBe(0);
    expect(telemetry.bufferedAmountBytes).toBe(0);
    expect(telemetry.relayUsed).toBe(false);
  });

  it("scales GF(2^41) Reed-Solomon parity and backpressure watermarks monotonically from expanded to nominal to contracted", () => {
    const directLan = recommendP2PAdaptiveTelemetry({
      rttMs: 8,
      packetLossRatio: 0,
      jitterMs: 1,
      bufferedAmountBytes: 0,
      relayUsed: false,
      sampledAtMs: 1_000,
    });
    const mobileWifi = recommendP2PAdaptiveTelemetry({
      rttMs: 135,
      packetLossRatio: 0.045,
      jitterMs: 22,
      bufferedAmountBytes: 128 * 1024,
      relayUsed: true,
      sampledAtMs: 2_000,
    });
    const degradedLink = recommendP2PAdaptiveTelemetry({
      rttMs: 420,
      packetLossRatio: 0.14,
      jitterMs: 75,
      bufferedAmountBytes: 512 * 1024,
      relayUsed: true,
      sampledAtMs: 3_000,
    });

    expect(directLan.profile).toBe(P2P_ADAPTIVE_TELEMETRY_PROFILE);
    expect(directLan.policy.mode).toBe("expanded");
    expect(directLan.policy.paritySymbols).toBe(2);
    expect(directLan.recommendedBufferLowThresholdBytes).toBeLessThanOrEqual(P2P_PACING_LOW_WATER_MAX_BYTES);
    expect(directLan.recommendedBufferLowThresholdBytes).toBeGreaterThan(60 * 1024);
    expect(directLan.recommendedHighWaterBytes).toBe(directLan.recommendedBufferLowThresholdBytes * 4);
    expect(directLan.relayRecommendation).toBe("direct_preferred");

    expect(mobileWifi.policy.mode).toBe("nominal");
    expect(mobileWifi.policy.paritySymbols).toBeGreaterThan(directLan.policy.paritySymbols);
    expect(mobileWifi.recommendedBufferLowThresholdBytes).toBeLessThan(directLan.recommendedBufferLowThresholdBytes);
    expect(mobileWifi.recommendedBufferLowThresholdBytes).toBeGreaterThan(degradedLink.recommendedBufferLowThresholdBytes);
    expect(mobileWifi.recommendedHighWaterBytes).toBe(mobileWifi.recommendedBufferLowThresholdBytes * 4);
    expect(mobileWifi.relayRecommendation).toBe("relay_active");

    expect(degradedLink.policy.mode).toBe("contracted");
    expect(degradedLink.policy.paritySymbols).toBeGreaterThanOrEqual(mobileWifi.policy.paritySymbols);
    expect(degradedLink.recommendedBufferLowThresholdBytes).toBe(P2P_PACING_LOW_WATER_MIN_BYTES);
    expect(degradedLink.recommendedHighWaterBytes).toBe(P2P_PACING_HIGH_WATER_MIN_BYTES);
    expect(degradedLink.relayRecommendation).toBe("relay_throttled");

    const cond = telemetryToChannelCondition(degradedLink.telemetry);
    expect(cond.medium).toBe("silica");
    expect(cond.temperatureK).toBeGreaterThan(293.15);

    // Core zero-dependency policy matches WLS_SPECTRAL_CHANNEL/1 recommendAdaptiveResilience identically
    for (const sample of [directLan, mobileWifi, degradedLink]) {
      expect(sample.policy).toEqual(recommendAdaptiveResilience(telemetryToChannelCondition(sample.telemetry)));
    }
  });

  it("unifies latency, packet loss, buffer pressure, and relay cost with cosh(2r) hyperbolic weighting (#9, #36)", () => {
    // Baseline clean link has cosh(0) = 1.0 and zero potential
    const zeroLink = computeUnifiedRoutingPotential({
      rttMs: 0,
      packetLossRatio: 0,
      jitterMs: 0,
      bufferedAmountBytes: 0,
      relayUsed: false,
      sampledAtMs: 1_000,
    });
    expect(zeroLink.basePotential).toBe(0);
    expect(zeroLink.hyperbolicWeight).toBe(1);
    expect(zeroLink.potential).toBe(0);
    expect(computeHyperbolicStressWeight(0)).toBe(1);
    expect(computeHyperbolicStressWeight(1)).toBeCloseTo(Math.cosh(2), 5);
    expect(computeHyperbolicStressWeight(Number.NaN)).toBe(1);
    expect(computeHyperbolicStressWeight(-3)).toBe(1);

    // Increasing any single cost dimension monotonically increases the unified potential
    const base = {
      rttMs: 60,
      packetLossRatio: 0.01,
      jitterMs: 8,
      bufferedAmountBytes: 32 * 1024,
      relayUsed: false,
      sampledAtMs: 2_000,
    };
    const pBase = computeUnifiedRoutingPotential(base);
    expect(computeUnifiedRoutingPotential({ ...base, rttMs: 240 }).potential).toBeGreaterThan(pBase.potential);
    expect(computeUnifiedRoutingPotential({ ...base, packetLossRatio: 0.06 }).potential).toBeGreaterThan(pBase.potential);
    expect(computeUnifiedRoutingPotential({ ...base, bufferedAmountBytes: 256 * 1024 }).potential).toBeGreaterThan(pBase.potential);
    expect(computeUnifiedRoutingPotential({ ...base, relayUsed: true }).potential).toBeGreaterThan(pBase.potential);

    // Retransmitting stressed lane receives hyperbolic cosh(2r) amplification before collapse
    const stressedDirect = {
      rttMs: 180,
      packetLossRatio: 0.055,
      jitterMs: 30,
      bufferedAmountBytes: 192 * 1024,
      relayUsed: false,
      sampledAtMs: 3_000,
    };
    const noRetx = computeUnifiedRoutingPotential(stressedDirect);
    const heavyRetx = computeUnifiedRoutingPotential({ ...stressedDirect, retransmitRatio: 0.6 });
    expect(heavyRetx.basePotential).toBe(noRetx.basePotential);
    expect(heavyRetx.hyperbolicWeight).toBeGreaterThan(noRetx.hyperbolicWeight);
    expect(heavyRetx.weightedCost).toBeGreaterThan(noRetx.weightedCost);
    expect(heavyRetx.potential).toBeGreaterThan(noRetx.potential);
    expect(heavyRetx.potential).toBeGreaterThan(0.55);

    // One unified potential coherently drives parity, squeezing profile, and TURN relay decision
    const snapRetx = recommendP2PAdaptiveTelemetry({ ...stressedDirect, retransmitRatio: 0.6 });
    expect(snapRetx.policy.mode).toBe("contracted");
    expect(snapRetx.relayRecommendation).toBe("fallback_to_turn");
    expect(recommendSqueezingLevelForTelemetry({ ...stressedDirect, retransmitRatio: 0.6 }, [0, 1, 2])).toBe(2);
    expect(recommendTurnRelayAction(0.1, false)).toBe("direct_preferred");
    expect(recommendTurnRelayAction(0.35, false)).toBe("direct_monitor");
    expect(recommendTurnRelayAction(0.75, false)).toBe("fallback_to_turn");
    expect(recommendTurnRelayAction(0.35, true)).toBe("relay_active");
    expect(recommendTurnRelayAction(0.75, true)).toBe("relay_throttled");

    // Outbound RTP retransmissions are extracted by extractWebRtcTelemetry
    const retxTelemetry = extractWebRtcTelemetry(
      [{ type: "outbound-rtp", packetsSent: 200, retransmittedPacketsSent: 30 }],
      0,
      4_000,
    );
    expect(retxTelemetry.retransmitRatio).toBe(0.15);
  });

  it("paces RTCDataChannel backpressure along a smooth, bounded, convex Bogoliubov-dispersion curve (#38)", () => {
    // Exact boundary clamping at endpoints and on invalid inputs
    const p0 = computeSmoothDispersionPacing(0);
    const p1 = computeSmoothDispersionPacing(1);
    expect(p0.dispersionThrottle).toBe(0);
    expect(p0.bufferLowThresholdBytes).toBe(P2P_PACING_LOW_WATER_MAX_BYTES);
    expect(p0.highWaterBytes).toBe(P2P_PACING_HIGH_WATER_MAX_BYTES);
    expect(p1.dispersionThrottle).toBe(1);
    expect(p1.bufferLowThresholdBytes).toBe(P2P_PACING_LOW_WATER_MIN_BYTES);
    expect(p1.highWaterBytes).toBe(P2P_PACING_HIGH_WATER_MIN_BYTES);
    expect(computeSmoothDispersionPacing(-5)).toEqual(p0);
    expect(computeSmoothDispersionPacing(5)).toEqual(p1);
    expect(computeSmoothDispersionPacing(Number.NaN)).toEqual(p0);

    // Monotonicity & smoothness across 100 steps (no hard jumps across 0.15 or 0.55)
    let prevThrottle = -1;
    let prevLow = P2P_PACING_LOW_WATER_MAX_BYTES + 1;
    let maxStepDropBytes = 0;
    for (let i = 0; i <= 100; i++) {
      const k = i / 100;
      const pacing = computeSmoothDispersionPacing(k);
      expect(pacing.dispersionThrottle).toBeGreaterThanOrEqual(prevThrottle);
      expect(pacing.bufferLowThresholdBytes).toBeLessThanOrEqual(prevLow);
      expect(pacing.bufferLowThresholdBytes).toBeGreaterThanOrEqual(P2P_PACING_LOW_WATER_MIN_BYTES);
      expect(pacing.bufferLowThresholdBytes).toBeLessThanOrEqual(P2P_PACING_LOW_WATER_MAX_BYTES);
      expect(pacing.highWaterBytes).toBe(pacing.bufferLowThresholdBytes * 4);
      if (i > 0) {
        maxStepDropBytes = Math.max(maxStepDropBytes, prevLow - pacing.bufferLowThresholdBytes);
      }
      prevThrottle = pacing.dispersionThrottle;
      prevLow = pacing.bufferLowThresholdBytes;
    }
    // Former 3-step jumps dropped low-water by 32,768 B in one step; smooth curve moves <= 1,200 B per 1% k
    expect(maxStepDropBytes).toBeLessThan(1_200);

    // Linear-to-quadratic convexity: slope at high k strictly exceeds slope at low k
    const lowSlope =
      (computeBogoliubovDispersionThrottle(0.15) - computeBogoliubovDispersionThrottle(0.05)) / 0.1;
    const highSlope =
      (computeBogoliubovDispersionThrottle(0.95) - computeBogoliubovDispersionThrottle(0.85)) / 0.1;
    expect(highSlope).toBeGreaterThan(lowSlope);
  });

  it("tracks deterministic hop/retry path-history phase freshness without mutating 51-bit payloads (#14)", () => {
    const fresh = computePathHistoryPhase();
    expect(fresh.phaseAngleRad).toBe(0);
    expect(fresh.freshnessWeight).toBe(1);

    const direct1 = advancePathHistoryPhase(fresh, "direct");
    const relayed = advancePathHistoryPhase(direct1, "turn_relay");
    const retried = advancePathHistoryPhase(relayed, "retry");

    expect(direct1.freshnessWeight).toBeLessThan(fresh.freshnessWeight);
    expect(relayed.freshnessWeight).toBeLessThan(direct1.freshnessWeight);
    expect(retried.freshnessWeight).toBeLessThan(relayed.freshnessWeight);
    expect(retried.directHops).toBe(1);
    expect(retried.turnRelayHops).toBe(1);
    expect(retried.retryCount).toBe(1);

    // Clamps cleanly at pi/2 -> freshnessWeight = 0 under extreme hops/retries
    const saturated = computePathHistoryPhase({ directHops: 0, turnRelayHops: 10, retryCount: 10 });
    expect(saturated.phaseAngleRad).toBeCloseTo(Math.PI / 2, 5);
    expect(saturated.freshnessWeight).toBe(0);

    // Encoding a frame with pathPhase never alters the 51-bit protected wavelengths
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.P2P_FILE_SHARING, "Phase-invariant payload");
    const telemetry = {
      rttMs: 90,
      packetLossRatio: 0.02,
      jitterMs: 12,
      bufferedAmountBytes: 64 * 1024,
      relayUsed: true,
      sampledAtMs: 5_000,
    };
    const slot = { slotIndex: 0, sequence: 1, emittedAtMs: 5_000, ttlMs: 30_000 };
    const pktA = encodeAdaptiveTelemetryFrame(frame, slot, telemetry, {
      pathPhase: { directHops: 0, turnRelayHops: 1, retryCount: 0 },
    });
    const pktB = encodeAdaptiveTelemetryFrame(frame, slot, telemetry, {
      pathPhase: { directHops: 0, turnRelayHops: 1, retryCount: 3 },
    });
    expect(pktA.protectedWavelengths).toEqual(pktB.protectedWavelengths);
    expect(pktA.packetAnchor).toBe(pktB.packetAnchor);
    expect(pktB.pathPhase!.freshnessWeight).toBeLessThan(pktA.pathPhase!.freshnessWeight);

    const decoded = decodeAdaptiveTelemetryFrame(pktB, 5_100);
    expect(decoded.pathPhase).toEqual(pktB.pathPhase);
    expect(Array.from(decoded.frame.wavelengths)).toEqual(Array.from(frame.wavelengths));
  });

  it("recovers corrupted GF(2^41) Reed-Solomon symbols end-to-end when driven by degraded WebRTC telemetry and rejects replay", () => {
    const frame = encodeLaneTextFrame(HUB_LANE_IDS.DIRECT_MESSAGING, "Adaptive P2P telemetry test");
    const degradedTelemetry = {
      rttMs: 380,
      packetLossRatio: 0.12,
      jitterMs: 65,
      bufferedAmountBytes: 384 * 1024,
      relayUsed: true,
      sampledAtMs: 10_000,
    };
    const slot = { slotIndex: 1, sequence: 7, emittedAtMs: 10_000, ttlMs: 30_000 };
    const packet = encodeAdaptiveTelemetryFrame(frame, slot, degradedTelemetry);
    expect(packet.mode).toBe("contracted");
    expect(packet.parityCount).toBeGreaterThanOrEqual(8);

    // Corrupt 2 full same-lane symbols (unknown error locations) + 1 erasure inside the protected packet
    const corrupted = {
      ...packet,
      protectedWavelengths: packet.protectedWavelengths.map((nm, i) => {
        if (i === 1 || i === 4) return packLaneWavelength(HUB_LANE_IDS.DIRECT_MESSAGING, BigInt(0x12345 + i));
        if (i === 7) return Number.NaN;
        return nm;
      }),
    };

    const guard = new TemporalWindowGuard();
    const decoded = decodeAdaptiveTelemetryFrame(corrupted, 10_500, { guard });
    expect(decoded.recovery.correctedSymbolErrors).toBe(2);
    expect(decoded.recovery.correctedErasures).toBe(1);
    expect(Array.from(decoded.frame.wavelengths)).toEqual(Array.from(frame.wavelengths));

    // Replaying the same temporal slot must fail closed
    expect(() => decodeAdaptiveTelemetryFrame(corrupted, 10_600, { guard })).toThrow(SpectralChannelError);
  });
});

// ── Negotiated Over-the-Wire GF(2^41) Reed-Solomon P2P Recovery Tests ────────

type WireIntercept = (
  direction: "s->r" | "r->s",
  data: string | Uint8Array | ArrayBuffer,
) => string | Uint8Array | ArrayBuffer | null;

function createPairedChannels(intercept?: WireIntercept) {
  const wire: Array<{ direction: "s->r" | "r->s"; data: string | Uint8Array | ArrayBuffer }> = [];
  const makeChannel = (direction: "s->r" | "r->s") => ({
    label: "fec-test",
    binaryType: "arraybuffer",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    readyState: "open" as RTCDataChannelState,
    onopen: undefined as (() => void) | undefined,
    onerror: undefined as (() => void) | undefined,
    onclose: undefined as (() => void) | undefined,
    onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
    peer: null as ReturnType<typeof makeChannel> | null,
    close() {
      if (this.readyState === "closed") return;
      this.readyState = "closed";
      const other = this.peer;
      if (other && other.readyState !== "closed") {
        other.readyState = "closed";
        queueMicrotask(() => other.onclose?.());
      }
    },
    send(data: string | Uint8Array | ArrayBuffer) {
      wire.push({ direction, data });
      const delivered = intercept ? intercept(direction, data) : data;
      if (delivered === null) return;
      const wireData = delivered instanceof Uint8Array
        ? delivered.buffer.slice(delivered.byteOffset, delivered.byteOffset + delivered.byteLength)
        : delivered;
      const other = this.peer;
      queueMicrotask(() => {
        if (other && other.readyState === "open") {
          other.onmessage?.({ data: wireData });
        }
      });
    },
  });
  const senderDc = makeChannel("s->r");
  const receiverDc = makeChannel("r->s");
  senderDc.peer = receiverDc;
  receiverDc.peer = senderDc;
  return { senderDc, receiverDc, wire };
}

function createFakePeerConnection(
  dc: ReturnType<typeof createPairedChannels>["senderDc"],
  role: "sender" | "receiver",
  statsEntries: Record<string, unknown>[] = [],
) {
  const pc = {
    connectionState: "connected" as RTCPeerConnectionState,
    remoteDescription: null as RTCSessionDescriptionInit | null,
    onicecandidate: undefined as ((event: { candidate: null }) => void) | undefined,
    onconnectionstatechange: undefined as (() => void) | undefined,
    ondatachannel: undefined as ((event: { channel: typeof dc }) => void) | undefined,
    createDataChannel(label: string) {
      dc.label = label;
      return dc as unknown as RTCDataChannel;
    },
    async getStats() {
      const map = new Map<string, Record<string, unknown>>();
      statsEntries.forEach((entry, idx) => map.set(String(entry.id ?? idx), entry));
      return map as unknown as RTCStatsReport;
    },
    async createOffer(): Promise<RTCSessionDescriptionInit> {
      return { type: "offer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" };
    },
    async createAnswer(): Promise<RTCSessionDescriptionInit> {
      return { type: "answer", sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n" };
    },
    async setLocalDescription() {},
    async setRemoteDescription(desc: RTCSessionDescriptionInit) {
      this.remoteDescription = desc;
      if (role === "receiver") {
        queueMicrotask(() => {
          dc.label = "fec-test";
          this.ondatachannel?.({ channel: dc });
        });
      } else {
        queueMicrotask(() => {
          dc.onopen?.();
          dc.peer?.onopen?.();
        });
      }
    },
    async addIceCandidate() {},
    close() {
      dc.close();
    },
  };
  return pc as unknown as RTCPeerConnection;
}

function localIntegrityFactory() {
  return async (size: number, merkle: boolean) => {
    const hash = createHash("sha256");
    const tree = merkle ? new IncrementalFileMerkle(size) : null;
    return {
      async write(bytes: ArrayBuffer) {
        const view = new Uint8Array(bytes);
        hash.update(view);
        tree?.update(view);
        return view;
      },
      async finish() {
        return { digest: hash.digest("hex"), merkle: tree ? tree.finish() : null };
      },
      close() {
        tree?.clear();
      },
    };
  };
}

const DEGRADED_TURN_STATS: Record<string, unknown>[] = [
  { id: "cand-l", type: "local-candidate", candidateType: "relay" },
  { id: "cand-r", type: "remote-candidate", candidateType: "srflx" },
  {
    id: "pair-1",
    type: "candidate-pair",
    nominated: true,
    state: "succeeded",
    currentRoundTripTime: 0.36,
    localCandidateId: "cand-l",
    remoteCandidateId: "cand-r",
  },
  {
    id: "rtp-in",
    type: "remote-inbound-rtp",
    packetsLost: 12,
    packetsReceived: 88,
    jitter: 0.06,
  },
];

function corruptStripeWavelengths(
  buf: ArrayBuffer,
  options: { errors?: number[]; erasures?: number[] },
): ArrayBuffer {
  const copy = buf.slice(0);
  const dv = new DataView(copy);
  const dataSymbols = dv.getUint16(20, true);
  const parityCount = new Uint8Array(copy, 7, 1)[0];
  const wavelengths = new Float64Array(copy, P2P_FEC_HEADER_BYTES, dataSymbols + parityCount);
  for (const idx of options.errors ?? []) {
    wavelengths[idx] = packLaneWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, BigInt(0x2a555 + idx));
  }
  for (const idx of options.erasures ?? []) {
    wavelengths[idx] = Number.NaN;
  }
  return copy;
}

const activeConnections: P2PFileConnection[] = [];
const activeServers: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const conn of activeConnections.splice(0)) conn.close();
  for (const srv of activeServers.splice(0)) await srv.close();
  vi.restoreAllMocks();
});

describe("WLS_P2P_RS_FEC/1 — Negotiated Over-the-Wire GF(2^41) Reed-Solomon P2P Recovery", () => {
  it("encodes and decodes 16 KiB binary chunks across bounded WLSF stripes and recovers errors + erasures", () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 53 + 11) & 0xff;

    const stripes = encodeP2PFecStripes({
      kind: 0,
      chunkIndex: 3,
      payload,
      paritySymbols: 8,
    });
    expect(stripes.length).toBe(4);
    for (const stripe of stripes) {
      expect(isP2PFecFrame(stripe)).toBe(true);
    }

    // Inject 2 unknown same-lane symbol errors + 2 erasures (2*2 + 2 = 6 <= 8) into stripe 1
    const damaged = corruptStripeWavelengths(stripes[1], { errors: [5, 400], erasures: [12, 819] });
    const reassembled = new Uint8Array(payload.length);
    let offset = 0;
    let totalErrors = 0;
    let totalErasures = 0;

    stripes.forEach((raw, idx) => {
      const decoded = decodeP2PFecStripe(idx === 1 ? damaged : raw);
      expect(decoded.kind).toBe(0);
      expect(decoded.chunkIndex).toBe(3);
      expect(decoded.stripeIndex).toBe(idx);
      expect(decoded.stripeCount).toBe(4);
      expect(decoded.parityCount).toBe(8);
      reassembled.set(decoded.bytes, offset);
      offset += decoded.bytes.byteLength;
      totalErrors += decoded.correctedSymbolErrors;
      totalErasures += decoded.correctedErasures;
    });

    expect(offset).toBe(payload.length);
    expect(Buffer.from(reassembled).equals(Buffer.from(payload))).toBe(true);
    expect(totalErrors).toBe(2);
    expect(totalErasures).toBe(2);

    // Excess erasures (9 > 8 parity) must fail closed
    const uncorrectable = corruptStripeWavelengths(stripes[0], {
      erasures: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    });
    expect(() => decodeP2PFecStripe(uncorrectable)).toThrow();
  });

  it("negotiates optional adaptiveFec capability in /ws/p2p-files signaling and defaults to off with legacy peers", async () => {
    const httpServer: Server = createServer();
    const expiresAt = new Date(Date.now() + 60_000);
    const sessionRows = [
      { id: "s-a", userId: "u-a", expiresAt },
      { id: "s-b", userId: "u-b", expiresAt },
    ];
    const sessions = new SessionSockets(async (ids) => sessionRows.filter((row) => ids.includes(row.id)));
    const channel = registerP2PFileChannel(httpServer, sessions, {
      session: async (token) => (token === "tok-a" ? sessionRows[0] : sessionRows[1]),
      settings: async (id) => ({ address: id === "u-a" ? "wnsp://alice" : "wnsp://bob", muted: false }),
      resolve: async (addr) => (addr === "wnsp://bob" ? { userId: "u-b", address: "wnsp://bob" } : { userId: "u-a", address: "wnsp://alice" }),
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;
    activeServers.push({
      close: async () => {
        channel.close();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      },
    });

    const connectWs = (token: string) =>
      new Promise<{ ws: WebSocket; inbox: Record<string, unknown>[] }>((resolve, reject) => {
        const inbox: Record<string, unknown>[] = [];
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/p2p-files`, {
          headers: { Origin: `http://127.0.0.1:${port}`, Cookie: `auth_token=${token}` },
        });
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          inbox.push(msg);
          if (msg.type === "ready") resolve({ ws, inbox });
        });
        ws.on("error", reject);
      });

    const waitFor = async (
      inbox: Record<string, unknown>[],
      predicate: (m: Record<string, unknown>) => boolean,
    ): Promise<Record<string, unknown>> => {
      for (let i = 0; i < 60; i++) {
        const found = inbox.find(predicate);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error("Timed out waiting for signaling message");
    };

    const alice = await connectWs("tok-a");
    const bob = await connectWs("tok-b");

    // 1. Both peers support adaptiveFec: 1 -> relayed on offer and accept
    alice.ws.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: "wnsp://bob",
      file: { name: "both-fec.bin", size: 32_768, type: "application/octet-stream" },
      adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
    }));
    const offer1 = await waitFor(bob.inbox, (m) => m.type === "offer" && (m.file as { name: string }).name === "both-fec.bin");
    expect(offer1.adaptiveFec).toBe(P2P_ADAPTIVE_FEC_VERSION);

    bob.ws.send(JSON.stringify({ type: "accept", id: offer1.id, adaptiveFec: P2P_ADAPTIVE_FEC_VERSION }));
    const accept1 = await waitFor(alice.inbox, (m) => m.type === "accept" && m.id === offer1.id);
    expect(accept1.adaptiveFec).toBe(P2P_ADAPTIVE_FEC_VERSION);

    // 2. Legacy recipient omits adaptiveFec -> sender sees adaptiveFec absent on accept
    alice.ws.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: "wnsp://bob",
      file: { name: "legacy-rx.bin", size: 16_384, type: "application/octet-stream" },
      adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
    }));
    const offer2 = await waitFor(bob.inbox, (m) => m.type === "offer" && (m.file as { name: string }).name === "legacy-rx.bin");
    bob.ws.send(JSON.stringify({ type: "accept", id: offer2.id }));
    const accept2 = await waitFor(alice.inbox, (m) => m.type === "accept" && m.id === offer2.id);
    expect(accept2.adaptiveFec).toBeUndefined();

    // 3. Legacy sender omits adaptiveFec -> absent on offer & accept even if recipient sends adaptiveFec: 1
    alice.ws.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: "wnsp://bob",
      file: { name: "legacy-tx.bin", size: 16_384, type: "application/octet-stream" },
    }));
    const offer3 = await waitFor(bob.inbox, (m) => m.type === "offer" && (m.file as { name: string }).name === "legacy-tx.bin");
    expect(offer3.adaptiveFec).toBeUndefined();
    bob.ws.send(JSON.stringify({ type: "accept", id: offer3.id, adaptiveFec: P2P_ADAPTIVE_FEC_VERSION }));
    const accept3 = await waitFor(alice.inbox, (m) => m.type === "accept" && m.id === offer3.id);
    expect(accept3.adaptiveFec).toBeUndefined();

    alice.ws.close();
    bob.ws.close();
  });

  it("recovers simulated symbol errors and erasures end-to-end on a degraded TURN-relayed non-PQ transfer before SHA-256 verification", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 2 + 777);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 29 + 7) & 0xff;
    const file = new File([payload], "degraded-link.bin", { type: "application/octet-stream" });

    let stripeSeen = 0;
    const { senderDc, receiverDc } = createPairedChannels((dir, data) => {
      if (dir === "s->r" && data instanceof ArrayBuffer && isP2PFecFrame(data)) {
        stripeSeen += 1;
        if (stripeSeen === 1) {
          // Inject 2 unknown symbol errors + 2 erasures on stripe 1
          return corruptStripeWavelengths(data, { errors: [3, 210], erasures: [19, 500] });
        }
        if (stripeSeen === 5) {
          // Inject 1 unknown error + 3 erasures on stripe 5
          return corruptStripeWavelengths(data, { errors: [44], erasures: [0, 100, 300] });
        }
      }
      return data;
    });

    const receiverFecStates: P2PAdaptiveFecState[] = [];
    const senderFailed = vi.fn();
    const receiverFailed = vi.fn();
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve) => { resolveReceived = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender", DEGRADED_TURN_STATS),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      fecState: (state) => receiverFecStates.push(state),
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob) => resolveReceived(blob),
      failed: receiverFailed,
      createPeer: () => createFakePeerConnection(receiverDc, "receiver", DEGRADED_TURN_STATS),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const receivedBlob = await receivedPromise;
    expect(senderFailed).not.toHaveBeenCalled();
    expect(receiverFailed).not.toHaveBeenCalled();

    const receivedBytes = new Uint8Array(await receivedBlob.arrayBuffer());
    expect(Buffer.from(receivedBytes).equals(Buffer.from(payload))).toBe(true);

    const finalFec = receiverFecStates.at(-1)!;
    expect(finalFec.negotiated).toBe(true);
    expect(finalFec.mode).toBe("active");
    expect(finalFec.paritySymbols).toBeGreaterThanOrEqual(8);
    expect(finalFec.blocksRecovered).toBe(2);
    expect(finalFec.correctedSymbolErrors).toBe(3);
    expect(finalFec.correctedErasures).toBe(5);
  });

  it("recovers corrupted/erased GF(2^41) stripes wrapping WLS_PQ_ENVELOPE/2 (X-Wing) + content-channel frames without altering PQ formats", async () => {
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(81) });
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(82) });
    const alice = await attachXWingToIdentity(aliceV1);
    const bob = await attachXWingToIdentity(bobV1);
    const bobPrekey = await generatePqV2SessionPrekey(bob);

    const payload = new Uint8Array(P2P_CHUNK_BYTES + 1024);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 41 + 3) & 0xff;
    const file = new File([payload], "pq-fec-protected.bin", { type: "application/octet-stream" });

    let fecStripeCount = 0;
    const { senderDc, receiverDc } = createPairedChannels((dir, data) => {
      if (dir === "s->r" && data instanceof ArrayBuffer && isP2PFecFrame(data)) {
        fecStripeCount += 1;
        if (fecStripeCount === 2) {
          // Corrupt 2 unknown symbols + 2 erasures inside an encrypted pq-chunk stripe
          return corruptStripeWavelengths(data, { errors: [7, 150], erasures: [33, 600] });
        }
      }
      return data;
    });

    const receiverFecStates: P2PAdaptiveFecState[] = [];
    const senderFailed = vi.fn();
    const receiverFailed = vi.fn();
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve) => { resolveReceived = resolve; });
    let resolveSenderCompleted!: () => void;
    const senderCompletedPromise = new Promise<void>((resolve) => { resolveSenderCompleted = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      pq: {
        localIdentity: alice,
        peerBundle: toPqV2PublicBundle(bob),
        peerPrekey: bobPrekey.publicPrekey,
      },
      contentChannels: "agreed",
      adaptiveFec: true,
      pqCompleted: () => resolveSenderCompleted(),
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender", DEGRADED_TURN_STATS),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      pq: {
        localIdentity: bob,
        localPrekey: bobPrekey,
        peerBundle: toPqV2PublicBundle(alice),
      },
      contentChannels: "agreed",
      adaptiveFec: true,
      fecState: (state) => receiverFecStates.push(state),
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob) => resolveReceived(blob),
      failed: receiverFailed,
      createPeer: () => createFakePeerConnection(receiverDc, "receiver", DEGRADED_TURN_STATS),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const [receivedBlob] = await Promise.all([receivedPromise, senderCompletedPromise]);
    expect(senderFailed).not.toHaveBeenCalled();
    expect(receiverFailed).not.toHaveBeenCalled();

    const receivedBytes = new Uint8Array(await receivedBlob.arrayBuffer());
    expect(Buffer.from(receivedBytes).equals(Buffer.from(payload))).toBe(true);

    const finalFec = receiverFecStates.at(-1)!;
    expect(finalFec.mode).toBe("active");
    expect(finalFec.blocksRecovered).toBe(1);
    expect(finalFec.correctedSymbolErrors).toBe(2);
    expect(finalFec.correctedErasures).toBe(2);
  });

  it("falls back seamlessly to the frozen 16 KiB wire format when adaptiveFec is false or omitted", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES + 256);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 19 + 5) & 0xff;
    const file = new File([payload], "legacy-wire.bin", { type: "application/octet-stream" });

    const { senderDc, receiverDc, wire } = createPairedChannels();
    const senderFecStates: P2PAdaptiveFecState[] = [];
    const receiverFecStates: P2PAdaptiveFecState[] = [];
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve) => { resolveReceived = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: false,
      fecState: (state) => senderFecStates.push(state),
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: false,
      fecState: (state) => receiverFecStates.push(state),
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob) => resolveReceived(blob),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const receivedBlob = await receivedPromise;
    const receivedBytes = new Uint8Array(await receivedBlob.arrayBuffer());
    expect(Buffer.from(receivedBytes).equals(Buffer.from(payload))).toBe(true);

    // Zero WLSF frames on the wire — exact frozen 16 KiB + 256 B chunks + "end" JSON
    const binaryFrames = wire.filter((w) => w.direction === "s->r" && (w.data instanceof Uint8Array || w.data instanceof ArrayBuffer));
    expect(binaryFrames.length).toBe(2);
    expect((binaryFrames[0].data as Uint8Array).byteLength).toBe(P2P_CHUNK_BYTES);
    expect((binaryFrames[1].data as Uint8Array).byteLength).toBe(256);
    expect(senderFecStates.at(-1)).toMatchObject({ negotiated: false, mode: "fallback", paritySymbols: 0 });
    expect(receiverFecStates.at(-1)).toMatchObject({ negotiated: false, mode: "fallback", paritySymbols: 0 });
  });

  it("applies smooth dispersion watermarks and emits unified routingPotential, relayRecommendation, and pathPhase on live P2PFileConnection telemetry", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES + 128);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 17 + 9) & 0xff;
    const file = new File([payload], "smooth-pacing.bin", { type: "application/octet-stream" });

    const nominalTurnStats: Record<string, unknown>[] = [
      { id: "cand-l", type: "local-candidate", candidateType: "relay" },
      { id: "cand-r", type: "remote-candidate", candidateType: "srflx" },
      {
        id: "pair-1",
        type: "candidate-pair",
        nominated: true,
        state: "succeeded",
        currentRoundTripTime: 0.135,
        localCandidateId: "cand-l",
        remoteCandidateId: "cand-r",
      },
      {
        id: "rtp-in",
        type: "remote-inbound-rtp",
        packetsLost: 4,
        packetsReceived: 96,
        jitter: 0.02,
      },
    ];

    const { senderDc, receiverDc } = createPairedChannels();
    const snapshots: P2PAdaptiveTelemetrySnapshot[] = [];
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve) => { resolveReceived = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      telemetry: (snap) => snapshots.push(snap),
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender", nominalTurnStats),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob) => resolveReceived(blob),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver", nominalTurnStats),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();
    await receivedPromise;

    expect(snapshots.length).toBeGreaterThanOrEqual(1);
    const snap = snapshots[0];
    expect(snap.routingPotential.relayCost).toBe(1);
    expect(snap.routingPotential.hyperbolicWeight).toBeGreaterThan(1);
    expect(snap.pacing.bufferLowThresholdBytes).toBeGreaterThan(P2P_PACING_LOW_WATER_MIN_BYTES);
    expect(snap.pacing.bufferLowThresholdBytes).toBeLessThan(P2P_PACING_LOW_WATER_MAX_BYTES);
    expect(senderDc.bufferedAmountLowThreshold).toBe(snap.pacing.bufferLowThresholdBytes);
    expect(snap.relayRecommendation).toBe("relay_active");
    expect(snap.pathPhase.turnRelayHops).toBe(1);
    expect(snap.pathPhase.freshnessWeight).toBeLessThan(1);
  });
});

// ── Phase 6: Heralded Q51 Session Commit (#28) & Blind XOR Relay Coding (#31) ─

describe("Phase 6 (#28): WLS_Q51_HERALD_COMMIT/1 — Heralded Q51 Session Commit", () => {
  const baseParams = {
    sessionId: "herald-session-2040",
    laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
    fileSizeBytes: 65_536,
    chunkBytes: P2P_CHUNK_BYTES,
    adaptiveFec: true,
    squeezingLevel: 1 as const,
    blindRelayCoding: true,
    pqVersion: 2 as const,
  };

  it("completes a compact Q51 heralded session commit and repairs a single-bit Hamming flip on the herald wavelength", () => {
    const t0 = 1_750_000_000_000;
    const commit = createQ51HeraldCommit(baseParams, {
      nonceHex: "0123456789abcdef0123456789abcdef",
      emittedAtMs: t0,
      ttlMs: 5_000,
    });
    expect(commit.profile).toBe(HERALD_COMMIT_PROFILE);
    expect(commit.role).toBe("initiator");
    expect(commit.commitmentDigestHex).toMatch(/^[0-9a-f]{64}$/);

    // Flip 1 bit inside the 47-bit interior of the on-grid herald wavelength
    const bits = unpackWavelengthTo51Bits(commit.heraldWavelengthNm);
    const flippedCommit = {
      ...commit,
      heraldWavelengthNm: pack51BitsToWavelength(bits ^ (1n << 7n)),
    };
    const preCheck = verifyQ51HeraldCommit(flippedCommit, baseParams, t0 + 25);
    expect(preCheck.valid).toBe(true);
    expect(preCheck.hammingCorrectedBits).toBe(1);

    const ack = respondToQ51HeraldCommit(flippedCommit, baseParams, {
      responderNonceHex: "fedcba9876543210fedcba9876543210",
      nowMs: t0 + 30,
    });
    expect(ack.role).toBe("responder");
    expect(ack.initiatorCommitmentHex).toBe(commit.commitmentDigestHex);

    const verified = verifyQ51HeraldAck(commit, ack, t0 + 55);
    expect(verified.verified).toBe(true);
    expect(verified.sessionId).toBe(baseParams.sessionId);
    expect(verified.jointSessionCommitHex).toBe(ack.jointSessionCommitHex);
    expect(verified.rttMs).toBe(55);
  });

  it("fails closed on parameter mismatch, tampered digest/wavelength, or expired herald TTL", () => {
    const t0 = 1_750_000_010_000;
    const commit = createQ51HeraldCommit(baseParams, { emittedAtMs: t0, ttlMs: 1_000 });

    // Parameter mismatches (file size, PQ version, squeezing, blind relay coding)
    expect(() =>
      respondToQ51HeraldCommit(commit, { ...baseParams, fileSizeBytes: 32_768 }, { nowMs: t0 + 10 }),
    ).toThrow(SpectralResilienceError);
    expect(() =>
      respondToQ51HeraldCommit(commit, { ...baseParams, pqVersion: 1 }, { nowMs: t0 + 10 }),
    ).toThrow(/pqVersion/);
    expect(() =>
      respondToQ51HeraldCommit(commit, { ...baseParams, blindRelayCoding: false }, { nowMs: t0 + 10 }),
    ).toThrow(/blindRelayCoding/);

    // Tampered digest
    const tamperedDigest = { ...commit, commitmentDigestHex: "0".repeat(64) };
    expect(() => verifyQ51HeraldCommit(tamperedDigest, baseParams, t0 + 10)).toThrow(SpectralResilienceError);

    // Expired herald
    expect(() => verifyQ51HeraldCommit(commit, baseParams, t0 + 1_001)).toThrow(/expired/i);

    // Responder ack bound to wrong initiator commitment
    const validAck = respondToQ51HeraldCommit(commit, baseParams, { nowMs: t0 + 20 });
    const otherCommit = createQ51HeraldCommit(baseParams, { emittedAtMs: t0, ttlMs: 1_000 });
    expect(() => verifyQ51HeraldAck(otherCommit, validAck, t0 + 30)).toThrow(/does not bind/i);
  });

  it("negotiates optional heraldCommit and blindRelayCoding capabilities in /ws/p2p-files signaling", async () => {
    const httpServer: Server = createServer();
    const expiresAt = new Date(Date.now() + 60_000);
    const sessionRows = [
      { id: "s-h1", userId: "u-h1", expiresAt },
      { id: "s-h2", userId: "u-h2", expiresAt },
    ];
    const sessions = new SessionSockets(async (ids) => sessionRows.filter((row) => ids.includes(row.id)));
    const channel = registerP2PFileChannel(httpServer, sessions, {
      session: async (token) => (token === "tok-h1" ? sessionRows[0] : sessionRows[1]),
      settings: async (id) => ({ address: id === "u-h1" ? "wnsp://herald-a" : "wnsp://herald-b", muted: false }),
      resolve: async (addr) =>
        addr === "wnsp://herald-b"
          ? { userId: "u-h2", address: "wnsp://herald-b" }
          : { userId: "u-h1", address: "wnsp://herald-a" },
    });
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const port = (httpServer.address() as { port: number }).port;
    activeServers.push({
      close: async () => {
        channel.close();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      },
    });

    const connectWs = (token: string) =>
      new Promise<{ ws: WebSocket; inbox: Record<string, unknown>[] }>((resolve, reject) => {
        const inbox: Record<string, unknown>[] = [];
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/p2p-files`, {
          headers: { Origin: `http://127.0.0.1:${port}`, Cookie: `auth_token=${token}` },
        });
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          inbox.push(msg);
          if (msg.type === "ready") resolve({ ws, inbox });
        });
        ws.on("error", reject);
      });

    const waitFor = async (
      inbox: Record<string, unknown>[],
      predicate: (m: Record<string, unknown>) => boolean,
    ): Promise<Record<string, unknown>> => {
      for (let i = 0; i < 60; i++) {
        const found = inbox.find(predicate);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error("Timed out waiting for signaling message");
    };

    const alice = await connectWs("tok-h1");
    const bob = await connectWs("tok-h2");

    // Both peers opt in -> relayed on offer and accept
    alice.ws.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: "wnsp://herald-b",
      file: { name: "herald-both.bin", size: 16_384, type: "application/octet-stream" },
      adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
      heraldCommit: P2P_HERALD_COMMIT_VERSION,
      blindRelayCoding: P2P_BLIND_RELAY_CODING_VERSION,
    }));
    const offer1 = await waitFor(bob.inbox, (m) => m.type === "offer" && (m.file as { name: string }).name === "herald-both.bin");
    expect(offer1.heraldCommit).toBe(P2P_HERALD_COMMIT_VERSION);
    expect(offer1.blindRelayCoding).toBe(P2P_BLIND_RELAY_CODING_VERSION);

    bob.ws.send(JSON.stringify({
      type: "accept",
      id: offer1.id,
      adaptiveFec: P2P_ADAPTIVE_FEC_VERSION,
      heraldCommit: P2P_HERALD_COMMIT_VERSION,
      blindRelayCoding: P2P_BLIND_RELAY_CODING_VERSION,
    }));
    const accept1 = await waitFor(alice.inbox, (m) => m.type === "accept" && m.id === offer1.id);
    expect(accept1.heraldCommit).toBe(P2P_HERALD_COMMIT_VERSION);
    expect(accept1.blindRelayCoding).toBe(P2P_BLIND_RELAY_CODING_VERSION);

    // Legacy recipient omits both -> absent on accept
    alice.ws.send(JSON.stringify({
      type: "offer",
      requestId: randomUUID(),
      recipient: "wnsp://herald-b",
      file: { name: "herald-legacy.bin", size: 16_384, type: "application/octet-stream" },
      heraldCommit: P2P_HERALD_COMMIT_VERSION,
      blindRelayCoding: P2P_BLIND_RELAY_CODING_VERSION,
    }));
    const offer2 = await waitFor(bob.inbox, (m) => m.type === "offer" && (m.file as { name: string }).name === "herald-legacy.bin");
    bob.ws.send(JSON.stringify({ type: "accept", id: offer2.id }));
    const accept2 = await waitFor(alice.inbox, (m) => m.type === "accept" && m.id === offer2.id);
    expect(accept2.heraldCommit).toBeUndefined();
    expect(accept2.blindRelayCoding).toBeUndefined();

    alice.ws.close();
    bob.ws.close();
  });

  it("completes heralded Q51 session commit on P2PFileConnection before transferring WLS_PQ_ENVELOPE/2 chunks", async () => {
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(91) });
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(92) });
    const alice = await attachXWingToIdentity(aliceV1);
    const bob = await attachXWingToIdentity(bobV1);
    const bobPrekey = await generatePqV2SessionPrekey(bob);

    const payload = new Uint8Array(P2P_CHUNK_BYTES + 512);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 37 + 13) & 0xff;
    const file = new File([payload], "heralded-pq.bin", { type: "application/octet-stream" });

    const { senderDc, receiverDc, wire } = createPairedChannels();
    const senderHeralds: Array<{ verified: boolean; jointSessionCommitHex?: string }> = [];
    const receiverHeralds: Array<{ verified: boolean; jointSessionCommitHex?: string }> = [];
    const senderFailed = vi.fn();
    const receiverFailed = vi.fn();
    let resolveReceived!: (blob: Blob) => void;
    const receivedPromise = new Promise<Blob>((resolve) => { resolveReceived = resolve; });
    let resolveSenderCompleted!: () => void;
    const senderCompletedPromise = new Promise<void>((resolve) => { resolveSenderCompleted = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: alice, peerBundle: toPqV2PublicBundle(bob), peerPrekey: bobPrekey.publicPrekey },
      contentChannels: "agreed",
      adaptiveFec: true,
      heraldCommit: { timeoutMs: 2_000, blindRelayCoding: true, squeezingLevel: 1 },
      onHeraldCommit: (res) => senderHeralds.push(res),
      pqCompleted: () => resolveSenderCompleted(),
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: senderFailed,
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: localIntegrityFactory(),
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      pq: { localIdentity: bob, localPrekey: bobPrekey, peerBundle: toPqV2PublicBundle(alice) },
      contentChannels: "agreed",
      adaptiveFec: true,
      heraldCommit: { timeoutMs: 2_000, blindRelayCoding: true, squeezingLevel: 1 },
      onHeraldCommit: (res) => receiverHeralds.push(res),
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: (blob) => resolveReceived(blob),
      failed: receiverFailed,
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const [receivedBlob] = await Promise.all([receivedPromise, senderCompletedPromise]);
    expect(senderFailed).not.toHaveBeenCalled();
    expect(receiverFailed).not.toHaveBeenCalled();
    expect(Buffer.from(new Uint8Array(await receivedBlob.arrayBuffer())).equals(Buffer.from(payload))).toBe(true);

    // First two frames on the wire must be q51-herald -> q51-herald-ack before any bulk data
    expect(typeof wire[0].data === "string" && wire[0].data.includes('"q51-herald"')).toBe(true);
    expect(typeof wire[1].data === "string" && wire[1].data.includes('"q51-herald-ack"')).toBe(true);
    expect(senderHeralds).toHaveLength(1);
    expect(receiverHeralds).toHaveLength(1);
    expect(senderHeralds[0].verified).toBe(true);
    expect(receiverHeralds[0].verified).toBe(true);
    expect(senderHeralds[0].jointSessionCommitHex).toBe(receiverHeralds[0].jointSessionCommitHex);
    expect(senderConn.getHeraldCommitDigest()).toBe(receiverConn.getHeraldCommitDigest());
  });

  it("fails closed cleanly on a dead route without allocating bulk integrity buffers or reading file slices", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 2);
    const file = new File([payload], "dead-route.bin", { type: "application/octet-stream" });

    // Simulate a dead route: drop every s->r frame after channel opens
    const { senderDc, receiverDc, wire } = createPairedChannels((dir) => (dir === "s->r" ? null : null));
    const createIntegritySpy = vi.fn(localIntegrityFactory());
    const senderHeralds: Array<{ verified: boolean; reason?: string }> = [];
    let resolveFailed!: (msg: string) => void;
    const failedPromise = new Promise<string>((resolve) => { resolveFailed = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      heraldCommit: { timeoutMs: 120 },
      onHeraldCommit: (res) => senderHeralds.push(res),
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: (msg) => resolveFailed(msg),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: createIntegritySpy,
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      heraldCommit: { timeoutMs: 120 },
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    const failMessage = await failedPromise;
    expect(failMessage).toMatch(/timed out on dead route/i);
    // Bulk integrity worker was NEVER allocated and only the 1 compact herald frame was sent
    expect(createIntegritySpy).not.toHaveBeenCalled();
    expect(wire.length).toBe(1);
    expect(typeof wire[0].data === "string" && wire[0].data.includes('"q51-herald"')).toBe(true);
    expect(senderHeralds).toEqual([
      expect.objectContaining({ verified: false }),
    ]);
  });

  it("rejects mismatched peer Q51 herald parameters before allocating bulk buffers", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES);
    const file = new File([payload], "mismatch.bin", { type: "application/octet-stream" });

    const { senderDc, receiverDc } = createPairedChannels();
    const createIntegritySpy = vi.fn(localIntegrityFactory());
    const receiverHeralds: Array<{ verified: boolean; reason?: string }> = [];
    let resolveReceiverFailed!: (msg: string) => void;
    const receiverFailedPromise = new Promise<string>((resolve) => { resolveReceiverFailed = resolve; });

    let senderConn!: P2PFileConnection;
    let receiverConn!: P2PFileConnection;

    senderConn = new P2PFileConnection({
      id: "fec-test",
      file,
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      heraldCommit: { timeoutMs: 500, squeezingLevel: 2, blindRelayCoding: true },
      signal: (sig) => { void receiverConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: vi.fn(),
      createPeer: () => createFakePeerConnection(senderDc, "sender"),
      createIntegrity: createIntegritySpy,
    });

    receiverConn = new P2PFileConnection({
      id: "fec-test",
      info: { name: file.name, size: file.size, type: file.type },
      adaptiveFec: true,
      // Mismatched squeezingLevel & blindRelayCoding
      heraldCommit: { timeoutMs: 500, squeezingLevel: 0, blindRelayCoding: false },
      onHeraldCommit: (res) => receiverHeralds.push(res),
      signal: (sig) => { void senderConn.signal(sig); },
      progress: vi.fn(),
      received: vi.fn(),
      failed: (msg) => resolveReceiverFailed(msg),
      createPeer: () => createFakePeerConnection(receiverDc, "receiver"),
    });

    activeConnections.push(senderConn, receiverConn);
    await senderConn.start();

    await receiverFailedPromise;
    expect(createIntegritySpy).not.toHaveBeenCalled();
    expect(receiverHeralds).toHaveLength(1);
    expect(receiverHeralds[0].verified).toBe(false);
    expect(receiverHeralds[0].reason).toMatch(/squeezingLevel|blindRelayCoding/);
  });
});

describe("Phase 6 (#31): WLS_BLIND_RELAY_XOR/1 — Blind XOR Relay Network Coding over GF(2^41)", () => {
  it("blindly combines opaque WLS_PQ_ENVELOPE/2 (X-Wing) frames via A XOR B without decrypting and recovers both peers' chunks in 1 downlink broadcast", async () => {
    const aliceV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(101) });
    const bobV1 = await generatePqDeviceIdentity({ signingSeed: new Uint8Array(32).fill(102) });
    const alice = await attachXWingToIdentity(aliceV1);
    const bob = await attachXWingToIdentity(bobV1);

    const secretFromAlice = "ALICE_TOP_SECRET_WLS_PQ_V2_PAYLOAD_ALPHA_9991";
    const secretFromBob = "BOB_CONFIDENTIAL_WLS_PQ_V2_PAYLOAD_OMEGA_7772";

    // Both peers encrypt their chunks end-to-end with WLS_PQ_ENVELOPE/2 (X-Wing + ML-DSA-65 + AES-256-GCM)
    const envA = await sealPqV2Envelope(
      {
        recipient: toPqV2PublicBundle(bob),
        plaintext: secretFromAlice,
        memoTag: "p2p:chunk:0",
      },
      alice,
    );
    const envB = await sealPqV2Envelope(
      {
        recipient: toPqV2PublicBundle(alice),
        plaintext: secretFromBob,
        memoTag: "p2p:chunk:1",
      },
      bob,
    );

    const opaqueBytesA = new TextEncoder().encode(JSON.stringify(envA));
    const opaqueBytesB = new TextEncoder().encode(JSON.stringify(envB));
    expect(opaqueBytesA.byteLength).toBeGreaterThan(100);
    expect(opaqueBytesB.byteLength).toBeGreaterThan(100);

    const sessionId = "blind-relay-session-pqv2";
    const frameA = packBlindRelayChunkFrame({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkId: "alice:0",
      chunkIndex: 0,
      opaqueBytes: opaqueBytesA,
    });
    const frameB = packBlindRelayChunkFrame({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkId: "bob:1",
      chunkIndex: 1,
      opaqueBytes: opaqueBytesB,
    });

    // Blind relay node receives ONLY opaque frames — zero keys, zero plaintext
    const relay = new BlindXorRelayNode<typeof HUB_LANE_IDS.P2P_FILE_SHARING>();
    relay.ingestChunk(frameA);
    relay.ingestChunk(frameB);

    // Relay emits ONE coded frame C = A XOR B instead of 2 separate downlink transmissions
    const coded = relay.combineBufferedPair(sessionId, "alice:0", "bob:1");
    expect(coded.profile).toBe(BLIND_RELAY_CODING_PROFILE);
    expect(coded.hopCount).toBe(1);
    expect(coded.constituentA.coefficientHex).toBe("1");
    expect(coded.constituentB.coefficientHex).toBe("1");

    // Prove relay blindness: neither secret plaintext appears anywhere in the coded wavelengths or metadata
    const codedRawStr = Buffer.from(coded.codedWavelengths.buffer).toString("latin1");
    const metaStr = JSON.stringify({ a: coded.constituentA, b: coded.constituentB });
    expect(codedRawStr).not.toContain("ALICE_TOP_SECRET");
    expect(codedRawStr).not.toContain("BOB_CONFIDENTIAL");
    expect(metaStr).not.toContain("ALICE_TOP_SECRET");
    expect(metaStr).not.toContain("BOB_CONFIDENTIAL");

    // Alice holds frameA -> recovers Bob's opaque WLS_PQ_ENVELOPE/2 frameB locally and decrypts it
    const recoveredForAlice = recoverBlindRelayPeerChunk(coded, frameA);
    expect(recoveredForAlice.recoveredChunkId).toBe("bob:1");
    expect(Buffer.from(recoveredForAlice.opaqueBytes).equals(Buffer.from(opaqueBytesB))).toBe(true);
    const decryptedByAlice = await openPqV2Envelope(
      JSON.parse(new TextDecoder().decode(recoveredForAlice.opaqueBytes)),
      alice,
    );
    expect(decryptedByAlice.plaintext).toBe(secretFromBob);

    // Bob holds frameB -> recovers Alice's opaque WLS_PQ_ENVELOPE/2 frameA locally and decrypts it
    const recoveredForBob = recoverBlindRelayPeerChunk(coded, frameB);
    expect(recoveredForBob.recoveredChunkId).toBe("alice:0");
    expect(Buffer.from(recoveredForBob.opaqueBytes).equals(Buffer.from(opaqueBytesA))).toBe(true);
    const decryptedByBob = await openPqV2Envelope(
      JSON.parse(new TextDecoder().decode(recoveredForBob.opaqueBytes)),
      bob,
    );
    expect(decryptedByBob.plaintext).toBe(secretFromAlice);

    expect(relay.getStats()).toEqual({
      profile: BLIND_RELAY_CODING_PROFILE,
      ingestedFrames: 2,
      combinedFrames: 1,
      forwardedFrames: 0,
      rejectedFrames: 0,
      activeBufferedFrames: 2,
    });
  });

  it("supports multi-hop blind relay forwarding, general GF(2^41) coefficients, unequal chunk lengths, and single-bit Hamming repair", () => {
    const sessionId = "multi-hop-gf41-session";
    const chunkA = new Uint8Array(731);
    const chunkB = new Uint8Array(1_203);
    const chunkD = new Uint8Array(509);
    for (let i = 0; i < chunkA.length; i++) chunkA[i] = (i * 13 + 7) & 0xff;
    for (let i = 0; i < chunkB.length; i++) chunkB[i] = (i * 29 + 19) & 0xff;
    for (let i = 0; i < chunkD.length; i++) chunkD[i] = (i * 43 + 31) & 0xff;

    const frameA = packBlindRelayChunkFrame({ sessionId, laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "c0", chunkIndex: 0, opaqueBytes: chunkA });
    const frameB = packBlindRelayChunkFrame({ sessionId, laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "c1", chunkIndex: 1, opaqueBytes: chunkB });
    const frameD = packBlindRelayChunkFrame({ sessionId, laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "c2", chunkIndex: 2, opaqueBytes: chunkD });

    // Verify unpack roundtrip
    expect(Buffer.from(unpackBlindRelayChunkFrame(frameA).opaqueBytes).equals(Buffer.from(chunkA))).toBe(true);

    const relay1 = new BlindXorRelayNode<typeof HUB_LANE_IDS.P2P_FILE_SHARING>();
    const relay2 = new BlindXorRelayNode<typeof HUB_LANE_IDS.P2P_FILE_SHARING>();
    const relay3 = new BlindXorRelayNode<typeof HUB_LANE_IDS.P2P_FILE_SHARING>();

    // Hop 1: non-trivial GF(2^41) linear combination C1 = alpha*A XOR beta*B
    const coded1 = combineBlindRelayChunks(frameA, frameB, {
      coeffA: 0x13579bn,
      coeffB: 0x2468acn,
    });
    // Forward across Relay 2 and Relay 3 (hopCount: 1 -> 2 -> 3)
    const hop2 = relay2.forwardCodedFrame(coded1);
    const hop3 = relay3.forwardCodedFrame(hop2);
    expect(hop3.hopCount).toBe(3);

    // Inject a 1-bit Hamming flip into a coded wavelength at hop 3
    const noisyWavelengths = new Float64Array(hop3.codedWavelengths);
    const raw51 = unpackWavelengthTo51Bits(noisyWavelengths[4]);
    noisyWavelengths[4] = pack51BitsToWavelength(raw51 ^ (1n << 11n));
    const noisyHop3 = { ...hop3, codedWavelengths: noisyWavelengths };

    // Peer holding only A recovers B from multi-hop C1
    const recB = recoverBlindRelayPeerChunk(noisyHop3, frameA);
    expect(recB.hopCount).toBe(3);
    expect(recB.hammingCorrectedBits).toBe(1);
    expect(Buffer.from(recB.opaqueBytes).equals(Buffer.from(chunkB))).toBe(true);

    // Chain: Relay 1 also emitted C2 = B XOR D -> peer uses recovered B to recover D in one pass
    relay1.ingestChunk(frameB);
    relay1.ingestChunk(frameD);
    const coded2 = relay1.combineBufferedPair(sessionId, "c1", "c2");
    const recD = recoverBlindRelayPeerChunk(coded2, recB.recoveredFrame);
    expect(recD.recoveredChunkId).toBe("c2");
    expect(Buffer.from(recD.opaqueBytes).equals(Buffer.from(chunkD))).toBe(true);
  });

  it("fails closed on self-XOR, cross-session/cross-lane mixing, tampered anchors, and hop-limit overflow", () => {
    const bytes1 = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    const bytes2 = new Uint8Array([9, 8, 7, 6, 5, 4, 3]);
    const f1 = packBlindRelayChunkFrame({ sessionId: "s1", laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "k1", chunkIndex: 0, opaqueBytes: bytes1 });
    const f2 = packBlindRelayChunkFrame({ sessionId: "s1", laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "k2", chunkIndex: 1, opaqueBytes: bytes2 });
    const fOtherSession = packBlindRelayChunkFrame({ sessionId: "s2", laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "k2", chunkIndex: 1, opaqueBytes: bytes2 });
    const fOtherLane = packBlindRelayChunkFrame({ sessionId: "s1", laneId: HUB_LANE_IDS.DIRECT_MESSAGING, chunkId: "k2", chunkIndex: 1, opaqueBytes: bytes2 });

    // Self-XOR rejected
    expect(() => combineBlindRelayChunks(f1, f1)).toThrow(SpectralResilienceError);
    // Cross-session rejected
    expect(() => combineBlindRelayChunks(f1, fOtherSession)).toThrow(/different sessions/i);
    // Cross-lane rejected
    expect(() => combineBlindRelayChunks(f1, fOtherLane as unknown as typeof f1)).toThrow(/different lanes/i);
    // Zero GF(2^41) coefficient rejected
    expect(() => combineBlindRelayChunks(f1, f2, { coeffA: 0n })).toThrow(SpectralResilienceError);

    // Tampered coded frame rejected
    const coded = combineBlindRelayChunks(f1, f2);
    const badCoded = { ...coded, codedAnchorHex: "f".repeat(64) };
    expect(() => recoverBlindRelayPeerChunk(badCoded, f1)).toThrow(/anchor verification/i);

    // Unrelated known chunk rejected
    const f3 = packBlindRelayChunkFrame({ sessionId: "s1", laneId: HUB_LANE_IDS.P2P_FILE_SHARING, chunkId: "k3", chunkIndex: 2, opaqueBytes: bytes2 });
    expect(() => recoverBlindRelayPeerChunk(coded, f3)).toThrow(/either constituent/i);

    // Hop limit exceeded rejected
    const relay = new BlindXorRelayNode<typeof HUB_LANE_IDS.P2P_FILE_SHARING>({ maxHops: 2 });
    const h2 = relay.forwardCodedFrame(coded);
    expect(h2.hopCount).toBe(2);
    expect(() => relay.forwardCodedFrame(h2)).toThrow(/hop limit/i);
  });
});
