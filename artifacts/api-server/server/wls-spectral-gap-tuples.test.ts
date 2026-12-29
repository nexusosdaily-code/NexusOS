// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)

import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  HILBERT_TUPLE_MAX_59BIT_VALUE,
  HilbertTupleError,
  STANDING_WAVE_LATCH_PROFILE,
  StandingWaveAckLatch,
  deriveChunkHilbertTuple,
  isStandingWavePair,
  mirrorHilbertTuple,
  packHilbertTupleFromBin,
} from "@shared/wls-spectral-gap-tuples";
import {
  BrowserStorageQ51CheckpointStore,
  MemoryQ51CheckpointStore,
  Q51CheckpointLatch,
  Q51_CHECKPOINT_BYTES_PER_WORD,
  Q51_CHECKPOINT_INITIAL_ANCHOR,
  Q51_CHECKPOINT_PROFILE,
  SpectralGapFrameError,
  WaveVaultQ51ResumeController,
  createQ51Checkpoint,
  deserializeQ51Checkpoint,
  packLaneWavelength,
  serializeQ51Checkpoint,
  verifyQ51Checkpoint,
  type Q51CheckpointRecord,
} from "@shared/wls-spectral-gap-frames";
import {
  LOSSLESS_SLIDING_WINDOW_PROFILE,
  LosslessWindowReceiver,
  LosslessWindowSender,
  SpectralResilienceError,
  decodeStandingWaveProtectedChunk,
  encodeStandingWaveProtectedChunk,
} from "@shared/wls-spectral-resilience";
import { HUB_LANE_IDS } from "@shared/wls-spectral-gap-v2";
import { P2P_CHUNK_BYTES } from "@shared/p2p-files";
import { IncrementalFileMerkle } from "@shared/p2p-integrity";
import { isP2PFecFrame } from "@shared/p2p-adaptive-telemetry";
import { P2PFileConnection } from "../../nexusos/src/lib/p2p-file-transfer";

describe("Claim #11 — Standing-Wave Bidirectional Ack-Latch (WLS_STANDING_WAVE_LATCH/1)", () => {
  it("pairs outgoing +k Hilbert tuples with exact -k mirror tuples and validates bit-exact symmetry", () => {
    const fwd = deriveChunkHilbertTuple({
      sessionId: "sess-11",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkIndex: 0,
      payloadAnchorHex: "a".repeat(64),
    });
    expect(fwd.dir).toBe("+k");
    expect(fwd.dirBit).toBe(0);

    const rev = mirrorHilbertTuple(fwd);
    expect(rev.dir).toBe("-k");
    expect(rev.dirBit).toBe(1);
    expect(rev.lambdaNm).toBe(fwd.lambdaNm);
    expect(rev.oam).toBe(fwd.oam);
    expect(rev.pol).toBe(fwd.pol);
    expect(rev.packed59).toBe(fwd.packed59 ^ 1n);

    expect(isStandingWavePair(fwd, rev)).toBe(true);
    expect(isStandingWavePair(fwd.packed59, rev.packed59)).toBe(true);
    // Reversed order (-k as forward, +k as reverse) must fail
    expect(isStandingWavePair(rev, fwd)).toBe(false);
    // Identical direction (+k, +k) must fail
    expect(isStandingWavePair(fwd, fwd)).toBe(false);
    // Different OAM or wavelength must fail
    const diffOam = packHilbertTupleFromBin({
      bin: fwd.bin,
      gapValue: fwd.gapValue,
      oam: (fwd.oam + 1) % 50,
      pol: fwd.pol,
      dir: "-k",
    });
    expect(isStandingWavePair(fwd, diffOam)).toBe(false);
    // Invalid 59-bit packed values return false safely
    expect(isStandingWavePair(fwd, HILBERT_TUPLE_MAX_59BIT_VALUE + 1n)).toBe(false);
  });

  it("tracks in-flight chunks, suppresses duplicate latches and duplicate acks, and advances contiguous watermark", () => {
    const latch = new StandingWaveAckLatch({ maxInFlight: 8 });
    const t0 = deriveChunkHilbertTuple({ sessionId: "s1", chunkIndex: 0 });
    const t1 = deriveChunkHilbertTuple({ sessionId: "s1", chunkIndex: 1 });
    const t2 = deriveChunkHilbertTuple({ sessionId: "s1", chunkIndex: 2 });

    const l0 = latch.latchOutgoing(0, t0, 1000);
    expect(l0.status).toBe("latched");
    expect(latch.isInFlight(0)).toBe(true);

    // Duplicate outgoing latch of exact same tuple is cleanly suppressed and counts retransmit
    const l0Dup = latch.latchOutgoing(0, t0, 1010);
    expect(l0Dup.status).toBe("duplicate_in_flight");
    if (l0Dup.status === "duplicate_in_flight") {
      expect(l0Dup.retransmitCount).toBe(1);
    }

    latch.latchOutgoing(1, t1, 1020);
    latch.latchOutgoing(2, t2, 1030);
    expect(latch.inFlightIndices()).toEqual([0, 1, 2]);

    // Out-of-order ack for chunk 2 settles chunk 2 without advancing contiguous watermark yet
    const a2 = latch.acknowledge(2, mirrorHilbertTuple(t2));
    expect(a2.status).toBe("acked");
    expect(a2.contiguousSettledIndex).toBe(0);
    expect(latch.isInFlight(2)).toBe(false);
    expect(latch.isSettled(2)).toBe(true);

    // Duplicate ack for chunk 2 is suppressed cleanly
    const a2Dup = latch.acknowledge(2, mirrorHilbertTuple(t2));
    expect(a2Dup.status).toBe("duplicate_ack");
    if (a2Dup.status === "duplicate_ack") {
      expect(a2Dup.duplicateAckCount).toBe(1);
    }

    // Acking 0 then 1 advances contiguous watermark all the way past 2 -> 3
    const a0 = latch.acknowledge(0, mirrorHilbertTuple(t0));
    expect(a0.contiguousSettledIndex).toBe(1);
    const a1 = latch.acknowledge(1, mirrorHilbertTuple(t1));
    expect(a1.contiguousSettledIndex).toBe(3);

    // Re-latching an already-settled chunk with the same tuple is suppressed
    const l1Again = latch.latchOutgoing(1, t1, 1050);
    expect(l1Again.status).toBe("already_settled");

    const stats = latch.getStats();
    expect(stats.profile).toBe(STANDING_WAVE_LATCH_PROFILE);
    expect(stats.latchedCount).toBe(3);
    expect(stats.ackedCount).toBe(3);
    expect(stats.duplicateLatchCount).toBe(2);
    expect(stats.duplicateAckCount).toBe(1);
    expect(stats.inFlightCount).toBe(0);
    expect(stats.contiguousSettledIndex).toBe(3);
  });

  it("fails closed on wrong direction, mismatched mirror tuple, conflicting re-bind, unlatched ack, or capacity overflow", () => {
    const latch = new StandingWaveAckLatch({ maxInFlight: 2 });
    const t0 = deriveChunkHilbertTuple({ sessionId: "s-err", chunkIndex: 0 });
    const t1 = deriveChunkHilbertTuple({ sessionId: "s-err", chunkIndex: 1 });
    const t2 = deriveChunkHilbertTuple({ sessionId: "s-err", chunkIndex: 2 });

    // Cannot latch a -k tuple as outgoing
    expect(() => latch.latchOutgoing(0, mirrorHilbertTuple(t0))).toThrow(HilbertTupleError);

    latch.latchOutgoing(0, t0);
    // Cannot re-bind chunk 0 to a different +k tuple
    expect(() => latch.latchOutgoing(0, t1)).toThrow(HilbertTupleError);
    // Cannot ack with a +k tuple
    expect(() => latch.acknowledge(0, t0)).toThrow(HilbertTupleError);
    // Cannot ack chunk 0 with chunk 1's -k mirror tuple
    expect(() => latch.acknowledge(0, mirrorHilbertTuple(t1))).toThrow(HilbertTupleError);
    // Cannot ack an unlatched chunk
    expect(() => latch.acknowledge(9, mirrorHilbertTuple(t1))).toThrow(HilbertTupleError);

    // Capacity bound enforced fail-closed
    latch.latchOutgoing(1, t1);
    expect(() => latch.latchOutgoing(2, t2)).toThrow(HilbertTupleError);
  });
});

describe("Claim #12 — Ordered Lossless Sliding Window with GF(2^41) Parity (WLS_LOSSLESS_WINDOW/1)", () => {
  it("recovers out-of-order arrivals, duplicates, packet drops, and GF(2^41) symbol errors/erasures into an exact ordered stream", () => {
    const sessionId = "window-session-1";
    const sender = new LosslessWindowSender({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      windowSize: 8,
      defaultParitySymbols: 6,
    });
    const receiver = new LosslessWindowReceiver({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      windowSize: 8,
    });

    const sourceChunks = Array.from({ length: 5 }, (_, idx) => {
      const buf = new Uint8Array(64);
      for (let i = 0; i < buf.length; i++) buf[i] = (idx * 41 + i * 17 + 3) & 0xff;
      return buf;
    });

    const packets = sourceChunks.map((chunk) => sender.sendNextChunk(chunk));
    expect(sender.getLatchStats().inFlightCount).toBe(5);

    // Corrupt packet 2 with 1 unknown same-lane symbol error + 2 erasures (2*1 + 2 = 4 <= 6 parity)
    const damagedPacket2 = {
      ...packets[2],
      protectedWavelengths: Array.from(packets[2].protectedWavelengths, (nm, i) => {
        if (i === 1) return packLaneWavelength(HUB_LANE_IDS.P2P_FILE_SHARING, 0x123456n);
        if (i === 4 || i === 7) return null;
        return nm;
      }),
    };

    const deliveredInOrder: Uint8Array[] = [];

    // Deliver out-of-order: [2 (damaged), 4, 2 (duplicate), 0] — chunk 1 and 3 are "dropped" initially
    const r2 = receiver.receiveChunk(damagedPacket2);
    expect(r2.status).toBe("buffered");
    expect(r2.delivered).toHaveLength(0);
    expect(receiver.missingIndices()).toEqual([0, 1]);
    sender.receiveAck(2, r2.reverseAckTuple);

    const r4 = receiver.receiveChunk(packets[4]);
    expect(r4.status).toBe("buffered");
    expect(receiver.missingIndices()).toEqual([0, 1, 3]);
    sender.receiveAck(4, r4.reverseAckTuple);

    // Duplicate of buffered chunk 2 is suppressed cleanly
    const r2Dup = receiver.receiveChunk(packets[2]);
    expect(r2Dup.status).toBe("duplicate_buffered");
    expect(r2Dup.delivered).toHaveLength(0);
    // Duplicate ack on sender is also suppressed cleanly
    const ack2Dup = sender.receiveAck(2, r2Dup.reverseAckTuple);
    expect(ack2Dup.ack.status).toBe("duplicate_ack");

    // Chunk 0 arrives -> delivers chunk 0 immediately
    const r0 = receiver.receiveChunk(packets[0]);
    expect(r0.status).toBe("delivered");
    expect(r0.delivered.map((c) => c.chunkIndex)).toEqual([0]);
    deliveredInOrder.push(...r0.delivered.map((c) => c.payload));
    sender.receiveAck(0, r0.reverseAckTuple);

    // Duplicate of already-delivered chunk 0 is suppressed (still returns exact -k ack)
    const r0Dup = receiver.receiveChunk(packets[0]);
    expect(r0Dup.status).toBe("duplicate_delivered");
    expect(r0Dup.delivered).toHaveLength(0);

    // Sender identifies exact dropped chunks [1, 3] for retransmission
    const retransmits = sender.getPendingRetransmits();
    expect(retransmits.map((p) => p.chunkIndex)).toEqual([1, 3]);

    // Retransmit chunk 1 -> drains [1, 2] in strict order!
    const r1 = receiver.receiveChunk(retransmits[0]);
    expect(r1.status).toBe("delivered");
    expect(r1.delivered.map((c) => c.chunkIndex)).toEqual([1, 2]);
    deliveredInOrder.push(...r1.delivered.map((c) => c.payload));
    sender.receiveAck(1, r1.reverseAckTuple);

    // Retransmit chunk 3 -> drains [3, 4] in strict order!
    const r3 = receiver.receiveChunk(retransmits[1]);
    expect(r3.status).toBe("delivered");
    expect(r3.delivered.map((c) => c.chunkIndex)).toEqual([3, 4]);
    deliveredInOrder.push(...r3.delivered.map((c) => c.payload));
    sender.receiveAck(3, r3.reverseAckTuple);

    expect(deliveredInOrder).toHaveLength(5);
    for (let i = 0; i < 5; i++) {
      expect(Buffer.from(deliveredInOrder[i]).equals(Buffer.from(sourceChunks[i]))).toBe(true);
    }

    const rxStats = receiver.getStats();
    expect(rxStats.profile).toBe(LOSSLESS_SLIDING_WINDOW_PROFILE);
    expect(rxStats.deliveredCount).toBe(5);
    expect(rxStats.duplicateCount).toBe(2);
    expect(rxStats.totalCorrectedSymbolErrors).toBe(1);
    expect(rxStats.totalCorrectedErasures).toBe(2);
    expect(sender.getLatchStats().inFlightCount).toBe(0);
    expect(sender.getLatchStats().contiguousSettledIndex).toBe(5);
  });

  it("fails closed on out-of-window chunks, tampered +k tuples, uncorrectable RS corruption, and reserved lanes", () => {
    const pkt = encodeStandingWaveProtectedChunk({
      sessionId: "fail-closed-win",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkIndex: 0,
      payload: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
      paritySymbols: 2,
    });

    // Tampered forward tuple fails closed
    const badTuple = {
      ...pkt,
      forwardTuple: deriveChunkHilbertTuple({ sessionId: "fail-closed-win", chunkIndex: 99 }),
    };
    expect(() => decodeStandingWaveProtectedChunk(badTuple)).toThrow(SpectralResilienceError);

    // Excess erasures (3 > 2 parity) fail closed
    const uncorrectable = {
      ...pkt,
      protectedWavelengths: Array.from(pkt.protectedWavelengths, (nm, i) => (i < 3 ? null : nm)),
    };
    expect(() => decodeStandingWaveProtectedChunk(uncorrectable)).toThrow(SpectralResilienceError);

    // Out-of-window chunk index fails closed
    const rx = new LosslessWindowReceiver({
      sessionId: "fail-closed-win",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      windowSize: 4,
    });
    const farChunk = encodeStandingWaveProtectedChunk({
      sessionId: "fail-closed-win",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      chunkIndex: 4,
      payload: new Uint8Array([9, 8, 7, 6, 5]),
      paritySymbols: 2,
    });
    expect(() => rx.receiveChunk(farChunk)).toThrow(SpectralResilienceError);

    // Reserved lane fails closed
    expect(() =>
      encodeStandingWaveProtectedChunk({
        sessionId: "fail-closed-win",
        laneId: 7 as never,
        chunkIndex: 0,
        payload: new Uint8Array([1, 2, 3]),
      }),
    ).toThrow(SpectralResilienceError);
  });

  it("enforces the sliding-window upper edge on head-of-line loss when later chunks are selectively acked", () => {
    const sessionId = "hol-window-bound";
    const windowSize = 4;
    const sender = new LosslessWindowSender({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      windowSize,
      defaultParitySymbols: 2,
    });
    const receiver = new LosslessWindowReceiver({
      sessionId,
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      windowSize,
    });

    const sent = Array.from({ length: windowSize }, (_, i) =>
      sender.sendNextChunk(new Uint8Array([i, i + 1, i + 2, i + 3, i + 4])),
    );
    expect(sender.canSend()).toBe(false);

    // Drop chunk 0; deliver and selectively ack chunks 1..3
    for (let i = 1; i < windowSize; i++) {
      const res = receiver.receiveChunk(sent[i]);
      expect(res.status).toBe("buffered");
      sender.receiveAck(i, res.reverseAckTuple);
    }

    // Even though only chunk 0 is still in flight (retained.size === 1 < 4),
    // nextChunkIndex (4) === contiguousSettledIndex (0) + windowSize (4), so sender MUST NOT outrun receiver window.
    expect(sender.getLatchStats().inFlightCount).toBe(1);
    expect(sender.getLatchStats().contiguousSettledIndex).toBe(0);
    expect(sender.canSend()).toBe(false);
    expect(() => sender.sendNextChunk(new Uint8Array([9, 9, 9, 9, 9]))).toThrow(SpectralResilienceError);

    // Once dropped chunk 0 is retransmitted and acked, contiguous watermark jumps to 4 and window opens
    const [retransmit0] = sender.getPendingRetransmits();
    expect(retransmit0.chunkIndex).toBe(0);
    const r0 = receiver.receiveChunk(retransmit0);
    expect(r0.delivered.map((c) => c.chunkIndex)).toEqual([0, 1, 2, 3]);
    sender.receiveAck(0, r0.reverseAckTuple);
    expect(sender.getLatchStats().contiguousSettledIndex).toBe(4);
    expect(sender.canSend()).toBe(true);
    const pkt4 = sender.sendNextChunk(new Uint8Array([4, 5, 6, 7, 8]));
    expect(pkt4.chunkIndex).toBe(4);
    const r4 = receiver.receiveChunk(pkt4);
    expect(r4.status).toBe("delivered");
    expect(r4.delivered.map((c) => c.chunkIndex)).toEqual([4]);
  });
});

describe("Claim #29 — Resumable Q51 Checkpoint Latch & Wave Vault Resume (WLS_Q51_CHECKPOINT_LATCH/1)", () => {
  it("persists and restores compact Q51 checkpoints across disconnect/resume for Wave Vault uploads", () => {
    const store = new MemoryQ51CheckpointStore();
    const uploadId = "vault-upload-42";
    const part0 = new Uint8Array(1024).fill(0x11);
    const part1 = new Uint8Array(1024).fill(0x22);
    const part2 = new Uint8Array(512).fill(0x33);
    const totalBytes = part0.byteLength + part1.byteLength + part2.byteLength;

    // Session 1: upload part 0 and part 1, then simulate abrupt browser disconnect
    const first = WaveVaultQ51ResumeController.beginOrResume({
      uploadId,
      totalBytes,
      store,
      nowMs: 1_000,
    });
    expect(first.resumed).toBe(false);
    expect(first.nextByteOffset).toBe(0);
    expect(first.checkpoint.merkleAnchor).toBe(Q51_CHECKPOINT_INITIAL_ANCHOR);

    first.controller.commitVerifiedPart({ partIndex: 0, bytes: part0, updatedAtMs: 1_100 });
    const cp1 = first.controller.commitVerifiedPart({ partIndex: 1, bytes: part1, updatedAtMs: 1_200 });
    expect(cp1.profile).toBe(Q51_CHECKPOINT_PROFILE);
    expect(cp1.verifiedChunkIndex).toBe(2);
    expect(cp1.verifiedBytes).toBe(2048);
    expect(cp1.verifiedWordIndex).toBe(Math.ceil(1024 / Q51_CHECKPOINT_BYTES_PER_WORD) * 2);

    // Session 2: reconnect & resume from exact verified Q51 word boundary & Merkle anchor
    const resumed = WaveVaultQ51ResumeController.beginOrResume({
      uploadId,
      totalBytes,
      store,
      expectedMerkleAnchor: cp1.merkleAnchor,
    });
    expect(resumed.resumed).toBe(true);
    expect(resumed.nextByteOffset).toBe(2048);
    expect(resumed.nextChunkIndex).toBe(2);
    expect(resumed.nextWordIndex).toBe(cp1.verifiedWordIndex);
    expect(resumed.checkpoint).toEqual(cp1);

    // Commit final part 2 and complete -> clears persisted checkpoint
    const cpFinal = resumed.controller.commitVerifiedPart({ partIndex: 2, bytes: part2, updatedAtMs: 1_300 });
    expect(cpFinal.verifiedBytes).toBe(totalBytes);
    const done = resumed.controller.complete();
    expect(done.verifiedBytes).toBe(totalBytes);
    expect(store.size).toBe(0);
  });

  it("fails closed on any corrupted, tampered, malformed, or session-mismatched Q51 checkpoint", () => {
    const fwd = deriveChunkHilbertTuple({ sessionId: "cp-sec", laneId: HUB_LANE_IDS.WAVE_VAULT, chunkIndex: 0 });
    const valid = createQ51Checkpoint({
      sessionId: "cp-sec",
      subsystem: "wave_vault_upload",
      laneId: HUB_LANE_IDS.WAVE_VAULT,
      verifiedWordIndex: 100,
      verifiedChunkIndex: 1,
      verifiedBytes: 500,
      totalBytes: 1000,
      merkleAnchor: "b".repeat(64),
      lastForwardTuple59: fwd.packed59.toString(16),
      parityState: {
        paritySymbols: 4,
        squeezingLevel: 1,
        windowSize: 16,
        recoveredErrors: 1,
        recoveredErasures: 2,
      },
      updatedAtMs: 5_000,
    });

    const serialized = serializeQ51Checkpoint(valid);
    expect(deserializeQ51Checkpoint(serialized)).toEqual(valid);

    // 1. Tampered verifiedWordIndex fails digest check
    const tamperedWord = { ...valid, verifiedWordIndex: 101 };
    expect(() => verifyQ51Checkpoint(tamperedWord)).toThrow(SpectralGapFrameError);

    // 2. Tampered merkleAnchor fails digest check
    const tamperedAnchor = { ...valid, merkleAnchor: "c".repeat(64) };
    expect(() => verifyQ51Checkpoint(tamperedAnchor)).toThrow(SpectralGapFrameError);

    // 3. Tampered digest fails
    const tamperedDigest = { ...valid, checkpointDigest: "0".repeat(64) };
    expect(() => verifyQ51Checkpoint(tamperedDigest)).toThrow(SpectralGapFrameError);

    // 4. Extra field rejected fail-closed
    expect(() => verifyQ51Checkpoint({ ...valid, injected: true })).toThrow(SpectralGapFrameError);

    // 5. Reserved lane (7) rejected fail-closed
    expect(() =>
      createQ51Checkpoint({
        ...valid,
        laneId: 7 as never,
      }),
    ).toThrow(SpectralGapFrameError);

    // 6. Reverse (-k) tuple in lastForwardTuple59 rejected fail-closed
    expect(() =>
      createQ51Checkpoint({
        ...valid,
        lastForwardTuple59: mirrorHilbertTuple(fwd).packed59.toString(16),
      }),
    ).toThrow(SpectralGapFrameError);

    // 7. Malformed / truncated JSON rejected fail-closed
    expect(() => deserializeQ51Checkpoint("{not-json")).toThrow(SpectralGapFrameError);
    expect(() => deserializeQ51Checkpoint("")).toThrow(SpectralGapFrameError);

    // 8. Persisted corrupt entry in store fails closed on restore (never silently ignored)
    const store = new MemoryQ51CheckpointStore();
    store.set(`wave_vault_upload:${HUB_LANE_IDS.WAVE_VAULT}:cp-sec`, serialized.replace('"verifiedBytes":500', '"verifiedBytes":501'));
    expect(() =>
      WaveVaultQ51ResumeController.beginOrResume({
        uploadId: "cp-sec",
        totalBytes: 1000,
        store,
      }),
    ).toThrow(SpectralGapFrameError);

    // 9. Session / totalBytes mismatch on restore fails closed
    const store2 = new MemoryQ51CheckpointStore();
    store2.set(`wave_vault_upload:${HUB_LANE_IDS.WAVE_VAULT}:cp-sec`, serialized);
    expect(() =>
      Q51CheckpointLatch.restore(store2, {
        sessionId: "cp-sec",
        subsystem: "wave_vault_upload",
        laneId: HUB_LANE_IDS.WAVE_VAULT,
        totalBytes: 2000, // mismatched size
      }),
    ).toThrow(SpectralGapFrameError);

    // 10. BrowserStorageQ51CheckpointStore round-trip with mock Storage
    const backing = new Map<string, string>();
    const browserStore = new BrowserStorageQ51CheckpointStore({
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => { backing.set(k, v); },
      removeItem: (k) => { backing.delete(k); },
    });
    browserStore.set("k1", serialized);
    expect(deserializeQ51Checkpoint(browserStore.get("k1")!)).toEqual(valid);
    browserStore.delete("k1");
    expect(browserStore.get("k1")).toBeNull();
  });
});

// ── End-to-End P2PFileConnection Integration (Out-of-Order, Duplicates & Resume) ──

const activeConnections: P2PFileConnection[] = [];

afterEach(() => {
  for (const conn of activeConnections.splice(0)) conn.close();
});

function createTestChannels(
  intercept?: (dir: "s->r" | "r->s", data: string | Uint8Array | ArrayBuffer, deliver: (d: string | Uint8Array | ArrayBuffer) => void) => boolean,
) {
  const sentFrames: Array<{ dir: "s->r" | "r->s"; data: string | Uint8Array | ArrayBuffer }> = [];
  const makeChannel = (dir: "s->r" | "r->s") => ({
    label: "phase4-p2p",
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
      sentFrames.push({ dir, data });
      const deliver = (payload: string | Uint8Array | ArrayBuffer) => {
        const wireData = payload instanceof Uint8Array
          ? payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
          : payload;
        const other = this.peer;
        queueMicrotask(() => {
          if (other && other.readyState === "open") {
            other.onmessage?.({ data: wireData });
          }
        });
      };
      if (intercept && intercept(dir, data, deliver)) return;
      deliver(data);
    },
  });
  const senderDc = makeChannel("s->r");
  const receiverDc = makeChannel("r->s");
  senderDc.peer = receiverDc;
  receiverDc.peer = senderDc;
  return { senderDc, receiverDc, sentFrames };
}

function createFakePc(dc: ReturnType<typeof createTestChannels>["senderDc"], role: "sender" | "receiver", channelId: string) {
  return {
    connectionState: "connected" as RTCPeerConnectionState,
    remoteDescription: null as RTCSessionDescriptionInit | null,
    onicecandidate: undefined as ((event: { candidate: null }) => void) | undefined,
    onconnectionstatechange: undefined as (() => void) | undefined,
    ondatachannel: undefined as ((event: { channel: typeof dc }) => void) | undefined,
    createDataChannel(label: string) {
      dc.label = label;
      return dc as unknown as RTCDataChannel;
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
          dc.label = channelId;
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
  } as unknown as RTCPeerConnection;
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

describe("P2PFileConnection Phase 4 integration — standing-wave window & resumable Q51 checkpoints", () => {
  it("delivers exact file despite out-of-order and duplicate FEC chunks when standingWaveWindow is enabled", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 3 + 321);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 37 + 9) & 0xff;
    const file = new File([payload], "reordered.bin", { type: "application/octet-stream" });

    // Hold chunk 0's stripes until chunk 1's stripes have been delivered, and duplicate chunk 1!
    const heldChunk0: ArrayBuffer[] = [];
    const chunk1Copy: ArrayBuffer[] = [];
    let released = false;

    const { senderDc, receiverDc } = createTestChannels((dir, data, deliver) => {
      if (dir === "s->r" && data instanceof ArrayBuffer && isP2PFecFrame(data)) {
        const chunkIdx = new DataView(data).getUint32(8, true);
        if (chunkIdx === 0 && !released) {
          heldChunk0.push(data);
          return true; // hold chunk 0
        }
        if (chunkIdx === 1) {
          chunk1Copy.push(data);
          deliver(data);
          if (chunk1Copy.length === 4 && !released) {
            released = true;
            // Deliver chunk 1 a SECOND time (duplicate!) before releasing held chunk 0
            for (const dup of chunk1Copy) deliver(dup);
            for (const h of heldChunk0) deliver(h);
          }
          return true;
        }
      }
      return false;
    });

    const receivedPromise = new Promise<Blob>((resolve, reject) => {
      let sender!: P2PFileConnection;
      let receiver!: P2PFileConnection;
      sender = new P2PFileConnection({
        id: "sw-reorder-1",
        info: { name: file.name, size: file.size, type: file.type },
        file,
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        signal: (sig) => void receiver.signal(sig),
        progress: () => {},
        received: () => {},
        failed: (msg) => reject(new Error(`sender failed: ${msg}`)),
        createPeer: () => createFakePc(senderDc, "sender", "sw-reorder-1"),
        createIntegrity: localIntegrityFactory(),
        merkle: false,
      });
      receiver = new P2PFileConnection({
        id: "sw-reorder-1",
        info: { name: file.name, size: file.size, type: file.type },
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        signal: (sig) => void sender.signal(sig),
        progress: () => {},
        received: (blob) => resolve(blob),
        failed: (msg) => reject(new Error(`receiver failed: ${msg}`)),
        createPeer: () => createFakePc(receiverDc, "receiver", "sw-reorder-1"),
        merkle: false,
      });
      activeConnections.push(sender, receiver);
      void sender.start();
    });

    const blob = await receivedPromise;
    const out = new Uint8Array(await blob.arrayBuffer());
    expect(Buffer.from(out).equals(Buffer.from(payload))).toBe(true);
  });

  it("resumes an interrupted P2P transfer from the exact verified Q51 checkpoint without re-sending verified chunks", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 3 + 123);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 19 + 5) & 0xff;
    const file = new File([payload], "resume-me.bin", { type: "application/octet-stream" });

    // Session 1: verify chunks 0 and 1, persist Q51 checkpoint, then disconnect
    const store = new MemoryQ51CheckpointStore();
    const rxLatch = new Q51CheckpointLatch({
      sessionId: "resume-p2p-1",
      subsystem: "p2p_file_transfer",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      totalBytes: file.size,
      store,
      parityState: { paritySymbols: 2, squeezingLevel: 1, windowSize: 16 },
    });
    const prefixChunk0 = payload.subarray(0, P2P_CHUNK_BYTES);
    const prefixChunk1 = payload.subarray(P2P_CHUNK_BYTES, P2P_CHUNK_BYTES * 2);
    const digest0 = createHash("sha256").update(prefixChunk0).digest("hex");
    const digest1 = createHash("sha256").update(prefixChunk1).digest("hex");
    rxLatch.recordVerifiedChunk({
      chunkIndex: 0,
      wordCount: Math.ceil(prefixChunk0.byteLength / Q51_CHECKPOINT_BYTES_PER_WORD),
      byteLength: prefixChunk0.byteLength,
      payloadOrDigestHex: digest0,
      forwardTuple: deriveChunkHilbertTuple({ sessionId: "resume-p2p-1", chunkIndex: 0, payloadAnchorHex: digest0 }),
    });
    const savedCp = rxLatch.recordVerifiedChunk({
      chunkIndex: 1,
      wordCount: Math.ceil(prefixChunk1.byteLength / Q51_CHECKPOINT_BYTES_PER_WORD),
      byteLength: prefixChunk1.byteLength,
      payloadOrDigestHex: digest1,
      forwardTuple: deriveChunkHilbertTuple({ sessionId: "resume-p2p-1", chunkIndex: 1, payloadAnchorHex: digest1 }),
    });

    // Restore persisted checkpoint from store
    const restoredCp = Q51CheckpointLatch.restore(store, {
      sessionId: "resume-p2p-1",
      subsystem: "p2p_file_transfer",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      totalBytes: file.size,
    })!;
    expect(restoredCp).toEqual(savedCp);
    expect(restoredCp.verifiedChunkIndex).toBe(2);
    expect(restoredCp.verifiedBytes).toBe(P2P_CHUNK_BYTES * 2);

    // Session 2: resume sender + receiver from restoredCp
    const { senderDc, receiverDc, sentFrames } = createTestChannels();
    const checkpointsSeen: Q51CheckpointRecord[] = [];

    const receivedPromise = new Promise<Blob>((resolve, reject) => {
      let sender!: P2PFileConnection;
      let receiver!: P2PFileConnection;
      sender = new P2PFileConnection({
        id: "resume-p2p-1",
        info: { name: file.name, size: file.size, type: file.type },
        file,
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        resumeFromCheckpoint: restoredCp,
        signal: (sig) => void receiver.signal(sig),
        progress: () => {},
        received: () => {},
        failed: (msg) => reject(new Error(`sender failed: ${msg}`)),
        createPeer: () => createFakePc(senderDc, "sender", "resume-p2p-1"),
        createIntegrity: localIntegrityFactory(),
        merkle: false,
      });
      receiver = new P2PFileConnection({
        id: "resume-p2p-1",
        info: { name: file.name, size: file.size, type: file.type },
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        checkpointStore: store,
        resumeFromCheckpoint: restoredCp,
        resumePrefixChunks: [prefixChunk0, prefixChunk1],
        onCheckpoint: (cp) => checkpointsSeen.push(cp),
        signal: (sig) => void sender.signal(sig),
        progress: () => {},
        received: (blob) => resolve(blob),
        failed: (msg) => reject(new Error(`receiver failed: ${msg}`)),
        createPeer: () => createFakePc(receiverDc, "receiver", "resume-p2p-1"),
        merkle: false,
      });
      activeConnections.push(sender, receiver);
      void sender.start();
    });

    const blob = await receivedPromise;
    const out = new Uint8Array(await blob.arrayBuffer());
    expect(Buffer.from(out).equals(Buffer.from(payload))).toBe(true);

    // Verify chunks 0 and 1 were NEVER re-transmitted on the wire!
    const transmittedChunkIndices = new Set<number>();
    for (const frame of sentFrames) {
      if (frame.dir === "s->r" && frame.data instanceof ArrayBuffer && isP2PFecFrame(frame.data)) {
        transmittedChunkIndices.add(new DataView(frame.data).getUint32(8, true));
      }
    }
    expect(transmittedChunkIndices.has(0)).toBe(false);
    expect(transmittedChunkIndices.has(1)).toBe(false);
    expect(transmittedChunkIndices.has(2)).toBe(true);
    expect(transmittedChunkIndices.has(3)).toBe(true);

    // Checkpoints advanced for chunks 2 and 3, and store was cleared on verified completion
    expect(checkpointsSeen.map((cp) => cp.verifiedChunkIndex)).toEqual([3, 4]);
    expect(store.size).toBe(0);
  });

  it("resumes an interrupted P2P transfer with default Merkle integrity enabled (merkle: true)", async () => {
    const payload = new Uint8Array(P2P_CHUNK_BYTES * 2 + 256);
    for (let i = 0; i < payload.length; i++) payload[i] = (i * 23 + 13) & 0xff;
    const file = new File([payload], "resume-merkle.bin", { type: "application/octet-stream" });

    const store = new MemoryQ51CheckpointStore();
    const rxLatch = new Q51CheckpointLatch({
      sessionId: "resume-merkle-1",
      subsystem: "p2p_file_transfer",
      laneId: HUB_LANE_IDS.P2P_FILE_SHARING,
      totalBytes: file.size,
      store,
      parityState: { paritySymbols: 2, squeezingLevel: 1, windowSize: 8 },
    });
    const prefix0 = payload.subarray(0, P2P_CHUNK_BYTES);
    const digest0 = createHash("sha256").update(prefix0).digest("hex");
    const savedCp = rxLatch.recordVerifiedChunk({
      chunkIndex: 0,
      wordCount: Math.ceil(prefix0.byteLength / Q51_CHECKPOINT_BYTES_PER_WORD),
      byteLength: prefix0.byteLength,
      payloadOrDigestHex: digest0,
      forwardTuple: deriveChunkHilbertTuple({ sessionId: "resume-merkle-1", chunkIndex: 0, payloadAnchorHex: digest0 }),
    });

    const { senderDc, receiverDc } = createTestChannels();
    const receivedPromise = new Promise<{ blob: Blob; receipt: unknown }>((resolve, reject) => {
      let sender!: P2PFileConnection;
      let receiver!: P2PFileConnection;
      sender = new P2PFileConnection({
        id: "resume-merkle-1",
        info: { name: file.name, size: file.size, type: file.type },
        file,
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        resumeFromCheckpoint: savedCp,
        signal: (sig) => void receiver.signal(sig),
        progress: () => {},
        received: () => {},
        failed: (msg) => reject(new Error(`sender failed: ${msg}`)),
        createPeer: () => createFakePc(senderDc, "sender", "resume-merkle-1"),
        createIntegrity: localIntegrityFactory(),
      });
      receiver = new P2PFileConnection({
        id: "resume-merkle-1",
        info: { name: file.name, size: file.size, type: file.type },
        adaptiveFec: true,
        standingWaveWindow: { windowSize: 8 },
        checkpointStore: store,
        resumeFromCheckpoint: savedCp,
        resumePrefixChunks: [prefix0],
        signal: (sig) => void sender.signal(sig),
        progress: () => {},
        received: (blob, receipt) => resolve({ blob, receipt }),
        failed: (msg) => reject(new Error(`receiver failed: ${msg}`)),
        createPeer: () => createFakePc(receiverDc, "receiver", "resume-merkle-1"),
      });
      activeConnections.push(sender, receiver);
      void sender.start();
    });

    const { blob, receipt } = await receivedPromise;
    const out = new Uint8Array(await blob.arrayBuffer());
    expect(Buffer.from(out).equals(Buffer.from(payload))).toBe(true);
    expect(receipt).toBeDefined();
    expect(store.size).toBe(0);
  });
});
