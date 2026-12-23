// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WavelengthScript Spectral-Gap Runtime Layer (`WLS-CORE-GAP/1`).
 *
 * Exposes first-class `SpectralGapValue` and zero-copy `Float64Array` `LaneFrame<L>`
 * operations to WavelengthScript programs while leaving the SHA-256-pinned
 * `WLS-CORE/1` parser, runtime, and VM security files completely untouched.
 *
 * Security boundaries:
 * - Zero-copy `LaneFrame<L>` buffers live in a bounded per-execution handle table
 *   (max 256 frames, max 256 wavelengths per VM-created frame) so WLS scripts never
 *   mutate raw `Float64Array` backing memory directly and cannot forge lane tags.
 * - Cross-lane operations fail closed at runtime with `SpectralGapFrameError`.
 * - Reserved lanes (6..14) fail closed; Lane 5 (`FINANCIAL_RECEIPT`) remains
 *   strictly structural and non-executing.
 * - Host capabilities may not shadow or replace `spectral_gap.*` operations.
 */

import {
  WlsCoreExecution,
  type CoreOptions,
  type CoreValue,
} from "./wls-core-runtime";
import {
  SpectralGapFrameError,
  assertLaneFrame,
  compareLaneFrames,
  compareSpectralGapValues,
  computeLaneFrameAnchor,
  computeSpectralMerkleAnchor,
  decodeLaneTextFrame,
  encodeLaneTextFrame,
  isAnyLaneFrame,
  isSpectralGapValue,
  packSpectralGapValue,
  sliceLaneFrame,
  unpackSpectralGapValue,
  unpackSpectralGapValueTo51Bits,
  type HubTextLaneId,
  type LaneFrame,
  type SpectralGapValue,
} from "./wls-spectral-gap-frames";
import {
  HUB_LANE_IDS,
  SPECTRAL_GAP_V2_PROFILE,
  getQ51SqueezingDescriptor,
  isActiveHubLaneId,
  isQ51SqueezingLevel,
  packSqueezedHubWavelength,
  unpackSqueezedHubWavelength,
  type HubActiveLaneId,
  type HubVisibility,
  type Q51SqueezingLevel,
} from "./wls-spectral-gap-v2";
import {
  TWO_MODE_DEFAULT_ROTATION_51,
  mixTwoModeWavelengthPair,
  unmixTwoModeWavelengthPair,
} from "./wls-spectral-resilience";
import {
  HilbertTupleError,
  computeHilbertTupleFrameAnchor,
  float64ToIeee754Hex,
  packHilbertTupleBytes,
  unpackHilbertAuxByte,
  unpackHilbertTuple59,
  unpackHilbertTupleBytes,
  unpackHilbertTupleFrame,
  unpackHilbertTupleFrameFromBuffer,
  type HilbertTuple,
} from "./wls-spectral-gap-tuples";
import {
  SPECTRAL_CHANNEL_PROFILE,
  TemporalWindowGuard,
  compensateChannelDrift,
  computeCombBufferCapacity,
  computeRetryStormAmplification,
  decodeAdaptiveChannelFrame,
  deskewTemporalFrames,
  encodeAdaptiveChannelFrame,
  normalizeChannelCondition,
  observeThroughChannel,
  recommendAdaptiveResilience,
  selectQuarantineLane,
  validateSessionCoherenceBound,
  validateTemporalSlot,
  verifyQueueConservation,
  type AdaptiveChannelPacket,
  type ChannelCondition,
  type QuarantineReason,
  type SessionCoherenceWindow,
  type TemporalSlot,
} from "./wls-spectral-channel";
import {
  computeLaneFramePhysics,
  computeSpectralWordPhysics,
  scaleWavelengthByOctave,
  unscaleWavelengthFromOctave,
} from "./wls-spectral-physics";
import {
  SpectralLaneTypeError,
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  assertCoreProgramLaneTypes,
  compileWlsSpectralGap,
  compileWlsSpectralGapStrict,
  hasWlsSpectralGapHeader,
  typecheckCoreProgramLanes,
  type CompileSpectralGapOptions,
  type SpectralGapCoreProgram,
  type SpectralLaneDiagnostic,
  type SpectralLaneTypecheckOptions,
  type SpectralLaneTypecheckReport,
} from "./wls-spectral-lane-typecheck";

export {
  SpectralLaneTypeError,
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  assertCoreProgramLaneTypes,
  compileWlsSpectralGap,
  compileWlsSpectralGapStrict,
  hasWlsSpectralGapHeader,
  typecheckCoreProgramLanes,
  type CompileSpectralGapOptions,
  type SpectralGapCoreProgram,
  type SpectralLaneDiagnostic,
  type SpectralLaneTypecheckOptions,
  type SpectralLaneTypecheckReport,
};

export const WLS_SPECTRAL_GAP_VM_MAX_FRAMES = 256;
export const WLS_SPECTRAL_GAP_VM_MAX_FRAME_LENGTH = 256;
export const WLS_SPECTRAL_GAP_HANDLE_TYPE = "WLS_SPECTRAL_GAP_FRAME/1" as const;

export type CoreSpectralValueType =
  | "null"
  | "boolean"
  | "number"
  | "string"
  | "spectral_gap"
  | "lane_frame"
  | "array"
  | "record";

export interface LaneFrameHandle<L extends HubActiveLaneId = HubActiveLaneId> {
  readonly [key: string]: CoreValue;
  readonly __wls_type: typeof WLS_SPECTRAL_GAP_HANDLE_TYPE;
  readonly handle: string;
  readonly profile: typeof SPECTRAL_GAP_V2_PROFILE;
  readonly laneId: L;
  readonly length: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly anchor: string;
}

export function isLaneFrameHandle(value: unknown): value is LaneFrameHandle<HubActiveLaneId> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.__wls_type === WLS_SPECTRAL_GAP_HANDLE_TYPE &&
    typeof rec.handle === "string" &&
    rec.profile === SPECTRAL_GAP_V2_PROFILE &&
    typeof rec.laneId === "number" &&
    isActiveHubLaneId(rec.laneId) &&
    typeof rec.length === "number" &&
    typeof rec.anchor === "string"
  );
}

/**
 * First-class type recognizer for WavelengthScript values, distinguishing
 * exact 51-bit `SpectralGapValue` coordinates and `LaneFrame` / `LaneFrameHandle`
 * values from plain numbers and records.
 */
export function coreSpectralValueType(
  value: CoreValue | LaneFrame<HubActiveLaneId>,
): CoreSpectralValueType {
  if (value === null) return "null";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string") return "string";
  if (typeof value === "number") return isSpectralGapValue(value) ? "spectral_gap" : "number";
  if (isAnyLaneFrame(value) || isLaneFrameHandle(value)) return "lane_frame";
  if (Array.isArray(value)) return "array";
  return "record";
}

function numericArg(name: string, value: CoreValue): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${name} requires a finite number`);
  }
  return value;
}

function activeLaneArg(name: string, value: CoreValue): HubActiveLaneId {
  const laneId = numericArg(name, value);
  if (!Number.isInteger(laneId) || !isActiveHubLaneId(laneId)) {
    throw new SpectralGapFrameError(
      "RESERVED_LANE",
      `Lane ${laneId} is reserved and fail-closed in ${SPECTRAL_GAP_V2_PROFILE}.`,
    );
  }
  return laneId;
}

function textLaneArg(name: string, value: CoreValue): HubTextLaneId {
  const laneId = activeLaneArg(name, value);
  if (laneId === HUB_LANE_IDS.KEY_CONTROL || laneId === HUB_LANE_IDS.EXTENDED_LANE) {
    throw new SpectralGapFrameError("LANE_MISMATCH", `Lane ${laneId} does not accept text frames.`);
  }
  return laneId;
}

function requireArity(name: string, args: CoreValue[], allowed: readonly number[]): void {
  if (!allowed.includes(args.length)) {
    throw new Error(`${name} received the wrong number of arguments (${args.length})`);
  }
}

const IEEE754_HEX_RE = /^[0-9a-fA-F]{16}$/;
const PACKED59_HEX_RE = /^[0-9a-fA-F]{1,32}$/;
const EVEN_HEX_BYTES_RE = /^(?:[0-9a-fA-F]{2})+$/;

function bytesToHexLocal(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytesLocal(
  hex: string,
  errorCode: "INVALID_TUPLE_BYTES" | "BUFFER_BOUNDS",
  label: string,
): Uint8Array {
  if (typeof hex !== "string" || !EVEN_HEX_BYTES_RE.test(hex)) {
    throw new HilbertTupleError(
      errorCode,
      `${label} requires a non-empty even-length hexadecimal string.`,
    );
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function parsePacked59HexLocal(hex: string): bigint {
  if (typeof hex !== "string" || !PACKED59_HEX_RE.test(hex)) {
    throw new HilbertTupleError(
      "INVALID_PACKED_59",
      "Packed 59-bit tuple hex string must be 1–32 hexadecimal characters.",
    );
  }
  return BigInt(`0x${hex}`);
}

function hilbertTupleToRecord(tuple: HilbertTuple): Record<string, CoreValue> {
  const bytes = packHilbertTupleBytes({
    lambdaNm: tuple.lambdaNm,
    oam: tuple.oam,
    pol: tuple.pol,
    dir: tuple.dir,
  });
  return {
    profile: tuple.profile,
    bin: tuple.bin,
    gapValue: Number(tuple.gapValue),
    wavelength51: Number(tuple.wavelength51),
    wavelength51Hex: tuple.wavelength51.toString(16).padStart(13, "0"),
    lambdaNm: tuple.lambdaNm,
    ieee754Hex: float64ToIeee754Hex(tuple.lambdaNm),
    oam: tuple.oam,
    pol: tuple.pol,
    polBit: tuple.polBit,
    dir: tuple.dir,
    dirBit: tuple.dirBit,
    auxByte: tuple.auxByte,
    packed59Hex: tuple.packed59.toString(16).padStart(15, "0"),
    tupleBytesHex: bytesToHexLocal(bytes),
  };
}

function float64ToIeee754HexLocal(nm: number): string {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, nm, false);
  return view.getBigUint64(0, false).toString(16).padStart(16, "0");
}

function ieee754HexToFloat64Local(hex: string): number {
  if (!IEEE754_HEX_RE.test(hex)) {
    throw new SpectralGapFrameError(
      "OFF_GRID_WAVELENGTH",
      "IEEE-754 hex string must be exactly 16 hexadecimal characters.",
    );
  }
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setBigUint64(0, BigInt(`0x${hex}`), false);
  return view.getFloat64(0, false);
}

function ieee754UnbiasedExponentLocal(nm: number): number {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, nm, false);
  const bits = view.getBigUint64(0, false);
  return Number((bits >> 52n) & 0x7ffn) - 1023;
}

function unpackWavelengthRecord(nm: number): Record<string, CoreValue> {
  if (!Number.isFinite(nm)) {
    throw new SpectralGapFrameError("OFF_GRID_WAVELENGTH", "Wavelength must be a finite binary64 number.");
  }
  const unpacked = unpackSpectralGapValue(nm as SpectralGapValue);
  const bits51 = unpackSpectralGapValueTo51Bits(nm as SpectralGapValue);
  return {
    bin: unpacked.bin,
    gapValue: Number(unpacked.gapValue),
    wavelength51: Number(bits51),
    wavelength51Hex: bits51.toString(16).padStart(13, "0"),
    wavelengthNm: nm,
    ieee754Hex: float64ToIeee754HexLocal(nm),
    exponent: ieee754UnbiasedExponentLocal(nm),
  };
}

export const SPECTRAL_GAP_BUILTIN_NAMES = Object.freeze([
  "spectral_gap.pack",
  "spectral_gap.unpack",
  "spectral_gap.is_valid",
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
  "spectral_gap.type",
  "spectral_gap.encode_text",
  "spectral_gap.decode_text",
  "spectral_gap.assert_lane",
  "spectral_gap.slice",
  "spectral_gap.anchor",
  "spectral_gap.merkle_root",
  "spectral_gap.compare",
  "spectral_gap.wavelengths",
  "spectral_gap.physics",
  "spectral_gap.scale_octave",
  "spectral_gap.unscale_octave",
  "spectral_gap.frame_physics",
  "spectral_gap.squeezing_info",
  "spectral_gap.pack_squeezed",
  "spectral_gap.unpack_squeezed",
  "spectral_gap.two_mode_mix",
  "spectral_gap.two_mode_unmix",
] as const);

export const SPECTRAL_CHANNEL_BUILTIN_NAMES = Object.freeze([
  "spectral_channel.observe",
  "spectral_channel.compensate",
  "spectral_channel.recommend_parity",
  "spectral_channel.adaptive_encode",
  "spectral_channel.adaptive_decode",
  "spectral_channel.deskew",
  "spectral_channel.check_coherence",
  "spectral_channel.comb_capacity",
  "spectral_channel.quarantine_lane",
  "spectral_channel.verify_queue",
  "spectral_channel.storm_amplification",
] as const);

/**
 * Per-execution bounded handle table owning real zero-copy `Float64Array`
 * `LaneFrame<L>` instances for a WavelengthScript run.
 */
export class WlsSpectralGapHost {
  private readonly frames = new Map<string, LaneFrame<HubActiveLaneId>>();
  private readonly temporalGuard = new TemporalWindowGuard();
  private nextId = 1;

  registerFrame<L extends HubActiveLaneId>(frame: LaneFrame<L>): LaneFrameHandle<L> {
    assertLaneFrame(frame, frame.laneId);
    if (frame.length > WLS_SPECTRAL_GAP_VM_MAX_FRAME_LENGTH) {
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        `WLS lane frame length ${frame.length} exceeds VM limit (${WLS_SPECTRAL_GAP_VM_MAX_FRAME_LENGTH}).`,
      );
    }
    if (this.frames.size >= WLS_SPECTRAL_GAP_VM_MAX_FRAMES) {
      throw new SpectralGapFrameError(
        "BUFFER_BOUNDS",
        `WLS spectral-gap handle table exceeds ${WLS_SPECTRAL_GAP_VM_MAX_FRAMES} frames.`,
      );
    }
    const handle = `sgf:${this.nextId++}`;
    this.frames.set(handle, frame);
    return Object.freeze({
      __wls_type: WLS_SPECTRAL_GAP_HANDLE_TYPE,
      handle,
      profile: frame.profile,
      laneId: frame.laneId,
      length: frame.length,
      byteOffset: frame.byteOffset,
      byteLength: frame.byteLength,
      anchor: computeLaneFrameAnchor(frame),
    });
  }

  resolveFrame<L extends HubActiveLaneId = HubActiveLaneId>(
    ref: CoreValue,
    expectedLaneId?: L,
  ): LaneFrame<L> {
    if (!isLaneFrameHandle(ref)) {
      throw new SpectralGapFrameError("INVALID_FRAME", "Expected a valid WLS LaneFrame handle.");
    }
    const frame = this.frames.get(ref.handle);
    if (!frame) {
      throw new SpectralGapFrameError("INVALID_FRAME", `Unknown or expired LaneFrame handle: ${ref.handle}`);
    }
    // Fail closed if the script forged a different laneId on the descriptor record
    if (ref.laneId !== frame.laneId) {
      throw new SpectralGapFrameError(
        "LANE_MISMATCH",
        `Forged LaneFrame descriptor: handle ${ref.handle} belongs to lane ${frame.laneId}, not lane ${ref.laneId}.`,
      );
    }
    if (expectedLaneId !== undefined) {
      assertLaneFrame(frame, expectedLaneId);
      return frame as LaneFrame<L>;
    }
    assertLaneFrame(frame, frame.laneId);
    return frame as LaneFrame<L>;
  }

  readonly capabilities: Readonly<Record<string, (args: CoreValue[]) => CoreValue>> = Object.freeze({
    "spectral_gap.pack": (args: CoreValue[]) => {
      requireArity("spectral_gap.pack", args, [2]);
      const bin = numericArg("spectral_gap.pack", args[0]);
      const gap = numericArg("spectral_gap.pack", args[1]);
      if (!Number.isSafeInteger(gap) || gap < 0) {
        throw new SpectralGapFrameError("OFF_GRID_WAVELENGTH", "Gap value must be a non-negative safe integer.");
      }
      return packSpectralGapValue(bin, BigInt(gap));
    },

    "spectral_gap.unpack": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack", args, [1]);
      const nm = numericArg("spectral_gap.unpack", args[0]);
      return unpackWavelengthRecord(nm);
    },

    "spectral_gap.is_valid": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid", args, [1]);
      return isSpectralGapValue(args[0]);
    },

    "spectral_gap.is_valid_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid_hex", args, [1]);
      if (typeof args[0] !== "string" || !IEEE754_HEX_RE.test(args[0])) {
        return false;
      }
      const nm = ieee754HexToFloat64Local(args[0]);
      return isSpectralGapValue(nm);
    },

    "spectral_gap.unpack_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_hex", args, [1]);
      if (typeof args[0] !== "string") {
        throw new SpectralGapFrameError("OFF_GRID_WAVELENGTH", "spectral_gap.unpack_hex requires a 16-character hex string.");
      }
      const nm = ieee754HexToFloat64Local(args[0]);
      return unpackWavelengthRecord(nm);
    },

    "spectral_gap.is_valid_aux_byte": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid_aux_byte", args, [1]);
      if (typeof args[0] !== "number") return false;
      try {
        unpackHilbertAuxByte(args[0]);
        return true;
      } catch {
        return false;
      }
    },

    "spectral_gap.unpack_aux_byte": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_aux_byte", args, [1]);
      if (typeof args[0] !== "number") {
        throw new HilbertTupleError("INVALID_AUX_BYTE", "spectral_gap.unpack_aux_byte requires a numeric auxByte.");
      }
      const decoded = unpackHilbertAuxByte(args[0]);
      return {
        auxByte: args[0],
        oam: decoded.oam,
        pol: decoded.pol,
        polBit: decoded.polBit,
        dir: decoded.dir,
        dirBit: decoded.dirBit,
      };
    },

    "spectral_gap.is_valid_tuple59_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid_tuple59_hex", args, [1]);
      if (typeof args[0] !== "string") return false;
      try {
        unpackHilbertTuple59(parsePacked59HexLocal(args[0]));
        return true;
      } catch {
        return false;
      }
    },

    "spectral_gap.unpack_tuple59_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_tuple59_hex", args, [1]);
      if (typeof args[0] !== "string") {
        throw new HilbertTupleError("INVALID_PACKED_59", "spectral_gap.unpack_tuple59_hex requires a hexadecimal string.");
      }
      return hilbertTupleToRecord(unpackHilbertTuple59(parsePacked59HexLocal(args[0])));
    },

    "spectral_gap.is_valid_tuple_bytes_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid_tuple_bytes_hex", args, [1]);
      if (typeof args[0] !== "string") return false;
      try {
        const bytes = hexToBytesLocal(args[0], "INVALID_TUPLE_BYTES", "spectral_gap.is_valid_tuple_bytes_hex");
        unpackHilbertTupleBytes(bytes);
        return true;
      } catch {
        return false;
      }
    },

    "spectral_gap.unpack_tuple_bytes_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_tuple_bytes_hex", args, [1]);
      if (typeof args[0] !== "string") {
        throw new HilbertTupleError(
          "INVALID_TUPLE_BYTES",
          "spectral_gap.unpack_tuple_bytes_hex requires an 18-character hexadecimal string.",
        );
      }
      const bytes = hexToBytesLocal(args[0], "INVALID_TUPLE_BYTES", "spectral_gap.unpack_tuple_bytes_hex");
      return hilbertTupleToRecord(unpackHilbertTupleBytes(bytes));
    },

    "spectral_gap.is_valid_tuple_frame_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.is_valid_tuple_frame_hex", args, [1]);
      if (typeof args[0] !== "string") return false;
      try {
        const bytes = hexToBytesLocal(args[0], "BUFFER_BOUNDS", "spectral_gap.is_valid_tuple_frame_hex");
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        unpackHilbertTupleFrameFromBuffer(ab);
        return true;
      } catch {
        return false;
      }
    },

    "spectral_gap.unpack_tuple_frame_hex": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_tuple_frame_hex", args, [1]);
      if (typeof args[0] !== "string") {
        throw new HilbertTupleError(
          "BUFFER_BOUNDS",
          "spectral_gap.unpack_tuple_frame_hex requires a hexadecimal WLSHT001 buffer string.",
        );
      }
      const bytes = hexToBytesLocal(args[0], "BUFFER_BOUNDS", "spectral_gap.unpack_tuple_frame_hex");
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const frame = unpackHilbertTupleFrameFromBuffer(ab);
      const tuples = unpackHilbertTupleFrame(frame);
      return {
        profile: frame.profile,
        tupleCount: frame.length,
        stride: frame.stride,
        byteLength: ab.byteLength,
        anchorSha256: computeHilbertTupleFrameAnchor(frame),
        tuples: tuples.map(hilbertTupleToRecord),
      };
    },

    "spectral_gap.type": (args: CoreValue[]) => {
      requireArity("spectral_gap.type", args, [1]);
      if (isLaneFrameHandle(args[0])) {
        this.resolveFrame(args[0]);
        return "lane_frame";
      }
      return coreSpectralValueType(args[0]);
    },

    "spectral_gap.encode_text": (args: CoreValue[]) => {
      requireArity("spectral_gap.encode_text", args, [2, 3]);
      const laneId = textLaneArg("spectral_gap.encode_text", args[0]);
      if (typeof args[1] !== "string") {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_gap.encode_text requires a string payload.");
      }
      let visibility: HubVisibility | undefined;
      if (args.length === 3) {
        if (args[2] !== "private" && args[2] !== "public") {
          throw new SpectralGapFrameError("INVALID_FRAME", "Visibility must be 'private' or 'public'.");
        }
        visibility = args[2];
      }
      const frame = encodeLaneTextFrame(laneId, args[1], visibility);
      return this.registerFrame(frame);
    },

    "spectral_gap.decode_text": (args: CoreValue[]) => {
      requireArity("spectral_gap.decode_text", args, [2]);
      const expectedLaneId = textLaneArg("spectral_gap.decode_text", args[1]);
      const frame = this.resolveFrame(args[0], expectedLaneId);
      return decodeLaneTextFrame(frame, expectedLaneId).text;
    },

    "spectral_gap.assert_lane": (args: CoreValue[]) => {
      requireArity("spectral_gap.assert_lane", args, [2]);
      const expectedLaneId = activeLaneArg("spectral_gap.assert_lane", args[1]);
      this.resolveFrame(args[0], expectedLaneId);
      return args[0];
    },

    "spectral_gap.slice": (args: CoreValue[]) => {
      requireArity("spectral_gap.slice", args, [2, 3]);
      const frame = this.resolveFrame(args[0]);
      const start = numericArg("spectral_gap.slice", args[1]);
      const end = args.length === 3 ? numericArg("spectral_gap.slice", args[2]) : frame.length;
      const sliced = sliceLaneFrame(frame, start, end);
      return this.registerFrame(sliced);
    },

    "spectral_gap.anchor": (args: CoreValue[]) => {
      requireArity("spectral_gap.anchor", args, [1]);
      const frame = this.resolveFrame(args[0]);
      return computeLaneFrameAnchor(frame);
    },

    "spectral_gap.merkle_root": (args: CoreValue[]) => {
      if (args.length === 0) {
        throw new SpectralGapFrameError("MERKLE_INVALID", "spectral_gap.merkle_root requires at least one LaneFrame handle.");
      }
      const items: CoreValue[] =
        args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      if (items.length === 0) {
        throw new SpectralGapFrameError("MERKLE_INVALID", "spectral_gap.merkle_root requires a non-empty array of LaneFrame handles.");
      }
      const resolved = items.map((item) => this.resolveFrame(item));
      return computeSpectralMerkleAnchor(resolved).root;
    },

    "spectral_gap.compare": (args: CoreValue[]) => {
      requireArity("spectral_gap.compare", args, [2]);
      if (typeof args[0] === "number" && typeof args[1] === "number") {
        return compareSpectralGapValues(args[0] as SpectralGapValue, args[1] as SpectralGapValue);
      }
      if (isLaneFrameHandle(args[0]) && isLaneFrameHandle(args[1])) {
        const a = this.resolveFrame(args[0]);
        const b = this.resolveFrame(args[1]);
        return compareLaneFrames(a, b);
      }
      throw new SpectralGapFrameError(
        "INVALID_FRAME",
        "spectral_gap.compare requires two SpectralGapValues or two same-lane LaneFrame handles.",
      );
    },

    "spectral_gap.wavelengths": (args: CoreValue[]) => {
      requireArity("spectral_gap.wavelengths", args, [1]);
      const frame = this.resolveFrame(args[0]);
      return Array.from(frame.wavelengths);
    },

    "spectral_gap.physics": (args: CoreValue[]) => {
      requireArity("spectral_gap.physics", args, [1]);
      const nm = numericArg("spectral_gap.physics", args[0]);
      const info = computeSpectralWordPhysics(nm);
      return {
        profile: info.profile,
        bin: info.bin,
        gapValue: Number(info.gapValue),
        hypercubeIndex51: Number(info.hypercubeIndex51),
        wavelengthNm: info.wavelengthNm,
        wavelengthM: info.wavelengthM,
        frequencyHz: info.frequencyHz,
        photonEnergyJ: info.photonEnergyJ,
        equivalentMassKg: info.equivalentMassKg,
        unitMassNormalized: info.unitMassNormalized,
        planckMassRatio: info.planckMassRatio,
        planckLengthTicksFrom380Nm: info.planckLengthTicksFrom380Nm.toString(),
        discreteQuantumWeight: Number(info.discreteQuantumWeight),
        russellHarmonic: {
          toneIndex: info.russellHarmonic.toneIndex,
          signedPhase: info.russellHarmonic.signedPhase,
          role: info.russellHarmonic.role,
          subIndexInTone: info.russellHarmonic.subIndexInTone,
          mirrorBin: info.russellHarmonic.mirrorBin,
        },
      };
    },

    "spectral_gap.scale_octave": (args: CoreValue[]) => {
      requireArity("spectral_gap.scale_octave", args, [2]);
      const nm = numericArg("spectral_gap.scale_octave", args[0]);
      const octaveDelta = numericArg("spectral_gap.scale_octave", args[1]);
      const scaled = scaleWavelengthByOctave(nm, octaveDelta);
      return {
        profile: scaled.profile,
        baseVisibleNm: scaled.baseVisibleNm,
        octaveDelta: scaled.octaveDelta,
        scaledWavelengthNm: scaled.scaledWavelengthNm,
        scaledFrequencyHz: scaled.scaledFrequencyHz,
        bandLabel: scaled.bandLabel,
      };
    },

    "spectral_gap.unscale_octave": (args: CoreValue[]) => {
      requireArity("spectral_gap.unscale_octave", args, [2]);
      const scaledNm = numericArg("spectral_gap.unscale_octave", args[0]);
      const octaveDelta = numericArg("spectral_gap.unscale_octave", args[1]);
      return unscaleWavelengthFromOctave(scaledNm, octaveDelta);
    },

    "spectral_gap.frame_physics": (args: CoreValue[]) => {
      requireArity("spectral_gap.frame_physics", args, [1]);
      const frame = this.resolveFrame(args[0]);
      const summary = computeLaneFramePhysics(frame);
      return {
        profile: summary.profile,
        lane: summary.lane,
        wordCount: summary.wordCount,
        totalEnergyJ: summary.totalEnergyJ,
        totalEquivalentMassKg: summary.totalEquivalentMassKg,
        totalUnitMassNormalized: summary.totalUnitMassNormalized,
        meanUnitMassNormalized: summary.meanUnitMassNormalized,
        exactQuantumSum: Number(summary.exactQuantumSum),
        toneCounts: Array.from(summary.toneCounts),
      };
    },

    "spectral_gap.squeezing_info": (args: CoreValue[]) => {
      requireArity("spectral_gap.squeezing_info", args, [1]);
      const r = numericArg("spectral_gap.squeezing_info", args[0]);
      const desc = getQ51SqueezingDescriptor(r);
      return {
        r: desc.r,
        name: desc.name,
        payloadBits: desc.payloadBits,
        parityBits: desc.parityBits,
        codewordBits: desc.codewordBits,
        correctableBits: desc.correctableBits,
        maxPayload: Number(desc.maxPayload),
        legacyCompatible: desc.legacyCompatible,
      };
    },

    "spectral_gap.pack_squeezed": (args: CoreValue[]) => {
      requireArity("spectral_gap.pack_squeezed", args, [2, 3]);
      const laneId = activeLaneArg("spectral_gap.pack_squeezed", args[0]);
      const payloadNum = numericArg("spectral_gap.pack_squeezed", args[1]);
      if (!Number.isSafeInteger(payloadNum) || payloadNum < 0) {
        throw new SpectralGapFrameError(
          "OFF_GRID_WAVELENGTH",
          "spectral_gap.pack_squeezed payload must be a non-negative safe integer.",
        );
      }
      const rNum = args.length === 3 ? numericArg("spectral_gap.pack_squeezed", args[2]) : 1;
      if (!isQ51SqueezingLevel(rNum)) {
        throw new SpectralGapFrameError(
          "INVALID_FRAME",
          `Unsupported Q51 squeezing profile r=${String(rNum)}; expected 0, 1, or 2.`,
        );
      }
      return packSqueezedHubWavelength(laneId, BigInt(payloadNum), rNum as Q51SqueezingLevel);
    },

    "spectral_gap.unpack_squeezed": (args: CoreValue[]) => {
      requireArity("spectral_gap.unpack_squeezed", args, [1, 2]);
      const nm = numericArg("spectral_gap.unpack_squeezed", args[0]);
      const rNum = args.length === 2 ? numericArg("spectral_gap.unpack_squeezed", args[1]) : 1;
      if (!isQ51SqueezingLevel(rNum)) {
        throw new SpectralGapFrameError(
          "INVALID_FRAME",
          `Unsupported Q51 squeezing profile r=${String(rNum)}; expected 0, 1, or 2.`,
        );
      }
      const unpacked = unpackSqueezedHubWavelength(nm, rNum as Q51SqueezingLevel);
      return {
        profile: unpacked.profile,
        r: unpacked.r,
        laneId: unpacked.laneId,
        payload: Number(unpacked.payload),
        payloadHex: unpacked.payload.toString(16),
        payloadBits: unpacked.payloadBits,
        parityBits: unpacked.parityBits,
        correctedBitPositions: [...unpacked.correctedBitPositions],
        correctedBits: unpacked.correctedBits,
        nm: unpacked.nm,
      };
    },

    "spectral_gap.two_mode_mix": (args: CoreValue[]) => {
      requireArity("spectral_gap.two_mode_mix", args, [2, 3]);
      const nmA = numericArg("spectral_gap.two_mode_mix", args[0]);
      const nmB = numericArg("spectral_gap.two_mode_mix", args[1]);
      const rotation =
        args.length === 3 ? numericArg("spectral_gap.two_mode_mix", args[2]) : TWO_MODE_DEFAULT_ROTATION_51;
      const mixed = mixTwoModeWavelengthPair(nmA, nmB, rotation);
      return {
        uNm: mixed.uNm,
        vNm: mixed.vNm,
        rotation,
      };
    },

    "spectral_gap.two_mode_unmix": (args: CoreValue[]) => {
      requireArity("spectral_gap.two_mode_unmix", args, [2, 3]);
      const uNm = numericArg("spectral_gap.two_mode_unmix", args[0]);
      const vNm = numericArg("spectral_gap.two_mode_unmix", args[1]);
      const rotation =
        args.length === 3 ? numericArg("spectral_gap.two_mode_unmix", args[2]) : TWO_MODE_DEFAULT_ROTATION_51;
      const unmixed = unmixTwoModeWavelengthPair(uNm, vNm, rotation);
      return {
        aNm: unmixed.aNm,
        bNm: unmixed.bNm,
        rotation,
      };
    },

    "spectral_channel.observe": (args: CoreValue[]) => {
      requireArity("spectral_channel.observe", args, [1, 2]);
      if (typeof args[0] !== "number") {
        throw new SpectralGapFrameError("OFF_GRID_WAVELENGTH", "spectral_channel.observe requires a numeric wavelength.");
      }
      const condArg = args[1] && typeof args[1] === "object" && !Array.isArray(args[1])
        ? (args[1] as Partial<ChannelCondition>)
        : undefined;
      const obs = observeThroughChannel(args[0], condArg);
      return {
        profile: obs.profile,
        canonicalLambdaNm: obs.canonicalLambdaNm,
        observedLambdaNm: obs.observedLambdaNm,
        deltaLambdaThermalNm: obs.deltaLambdaThermalNm,
        deltaLambdaPressureNm: obs.deltaLambdaPressureNm,
        deltaLambdaDopplerNm: obs.deltaLambdaDopplerNm,
        birefringencePhaseRad: obs.birefringencePhaseRad,
        dispersionDelayPs: obs.dispersionDelayPs,
        stressScore: obs.stressScore,
      };
    },

    "spectral_channel.compensate": (args: CoreValue[]) => {
      requireArity("spectral_channel.compensate", args, [1, 2]);
      if (typeof args[0] !== "number") {
        throw new SpectralGapFrameError("OFF_GRID_WAVELENGTH", "spectral_channel.compensate requires a numeric observed wavelength.");
      }
      const condArg = args[1] && typeof args[1] === "object" && !Array.isArray(args[1])
        ? (args[1] as Partial<ChannelCondition>)
        : undefined;
      const res = compensateChannelDrift(args[0], condArg);
      return {
        canonicalLambdaNm: res.canonicalLambdaNm,
        residualNm: res.residualNm,
      };
    },

    "spectral_channel.recommend_parity": (args: CoreValue[]) => {
      requireArity("spectral_channel.recommend_parity", args, [0, 1]);
      const condArg = args[0] && typeof args[0] === "object" && !Array.isArray(args[0])
        ? (args[0] as Partial<ChannelCondition>)
        : undefined;
      const policy = recommendAdaptiveResilience(condArg);
      return {
        profile: policy.profile,
        mode: policy.mode,
        paritySymbols: policy.paritySymbols,
        guardBandNm: policy.guardBandNm,
        stressScore: policy.stressScore,
        recommendedMaxSkewMs: policy.recommendedMaxSkewMs,
      };
    },

    "spectral_channel.adaptive_encode": (args: CoreValue[]) => {
      requireArity("spectral_channel.adaptive_encode", args, [2, 3]);
      const frame = this.resolveFrame(args[0]);
      if (!args[1] || typeof args[1] !== "object" || Array.isArray(args[1])) {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.adaptive_encode requires a TemporalSlot record.");
      }
      const slot = validateTemporalSlot(args[1] as unknown as TemporalSlot);
      const condArg = args[2] && typeof args[2] === "object" && !Array.isArray(args[2])
        ? (args[2] as Partial<ChannelCondition>)
        : undefined;
      const pkt = encodeAdaptiveChannelFrame(frame, slot, condArg);
      return {
        profile: pkt.profile,
        laneId: pkt.laneId,
        dataLength: pkt.dataLength,
        parityCount: pkt.parityCount,
        mode: pkt.mode,
        slot: {
          slotIndex: pkt.slot.slotIndex,
          sequence: pkt.slot.sequence,
          emittedAtMs: pkt.slot.emittedAtMs,
          ttlMs: pkt.slot.ttlMs,
        },
        condition: {
          temperatureK: pkt.condition.temperatureK,
          pressureKPa: pkt.condition.pressureKPa,
          velocityMps: pkt.condition.velocityMps,
          medium: pkt.condition.medium,
          linkLengthKm: pkt.condition.linkLengthKm ?? 0,
        },
        protectedWavelengths: Array.from(pkt.protectedWavelengths),
        packetAnchor: pkt.packetAnchor,
      };
    },

    "spectral_channel.adaptive_decode": (args: CoreValue[]) => {
      requireArity("spectral_channel.adaptive_decode", args, [2]);
      if (!args[0] || typeof args[0] !== "object" || Array.isArray(args[0])) {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.adaptive_decode requires an AdaptiveChannelPacket record.");
      }
      if (typeof args[1] !== "number") {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.adaptive_decode requires a numeric nowMs.");
      }
      const raw = args[0] as Record<string, unknown>;
      const pkt: AdaptiveChannelPacket<HubActiveLaneId> = {
        profile: raw.profile as typeof SPECTRAL_CHANNEL_PROFILE,
        laneId: raw.laneId as HubActiveLaneId,
        dataLength: raw.dataLength as number,
        parityCount: raw.parityCount as number,
        mode: raw.mode as AdaptiveChannelPacket["mode"],
        slot: validateTemporalSlot(raw.slot as TemporalSlot),
        condition: normalizeChannelCondition(raw.condition as Partial<ChannelCondition>),
        protectedWavelengths: (Array.isArray(raw.protectedWavelengths) ? raw.protectedWavelengths : []) as number[],
        packetAnchor: String(raw.packetAnchor ?? ""),
      };
      const decoded = decodeAdaptiveChannelFrame(pkt, args[1], { guard: this.temporalGuard });
      const handle = this.registerFrame(decoded.frame);
      return {
        frame: handle,
        laneId: decoded.laneId,
        mode: decoded.mode,
        correctedErasures: decoded.recovery.correctedErasures,
        correctedSymbolErrors: decoded.recovery.correctedSymbolErrors,
        hammingCorrectedBits: decoded.recovery.hammingCorrectedBits,
        packetAnchor: decoded.packetAnchor,
      };
    },

    "spectral_channel.deskew": (args: CoreValue[]) => {
      requireArity("spectral_channel.deskew", args, [2]);
      if (!Array.isArray(args[0]) || typeof args[1] !== "number") {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.deskew requires (packetsArray, nowMs).");
      }
      const items = args[0].map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          throw new SpectralGapFrameError("INVALID_FRAME", "Each deskew entry must be a record with a slot field.");
        }
        const rec = entry as Record<string, CoreValue>;
        return { slot: validateTemporalSlot(rec.slot as unknown as TemporalSlot), entry: rec };
      });
      const result = deskewTemporalFrames(items, args[1]);
      return {
        ordered: result.ordered.map((x) => x.entry),
        droppedExpired: result.droppedExpired,
        droppedDuplicates: result.droppedDuplicates,
        maxSkewMs: result.maxSkewMs,
      };
    },

    "spectral_channel.check_coherence": (args: CoreValue[]) => {
      requireArity("spectral_channel.check_coherence", args, [3]);
      if (!args[0] || typeof args[0] !== "object" || Array.isArray(args[0])) {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.check_coherence requires a window record.");
      }
      const sampleEmittedAtMs = numericArg("spectral_channel.check_coherence", args[1]);
      const nowMs = numericArg("spectral_channel.check_coherence", args[2]);
      const res = validateSessionCoherenceBound(
        args[0] as unknown as SessionCoherenceWindow,
        sampleEmittedAtMs,
        nowMs,
      );
      return {
        profile: res.profile,
        valid: res.valid,
        reason: res.reason ?? null,
        sessionExpiresAtMs: res.sessionExpiresAtMs,
        telemetryExpiresAtMs: res.telemetryExpiresAtMs,
        effectiveExpiresAtMs: res.effectiveExpiresAtMs,
        remainingMs: res.remainingMs,
        coherenceRatio: res.coherenceRatio,
      };
    },

    "spectral_channel.comb_capacity": (args: CoreValue[]) => {
      requireArity("spectral_channel.comb_capacity", args, [2]);
      const ramBudgetBytes = numericArg("spectral_channel.comb_capacity", args[0]);
      const sliceSizeBytes = numericArg("spectral_channel.comb_capacity", args[1]);
      return computeCombBufferCapacity(ramBudgetBytes, sliceSizeBytes);
    },

    "spectral_channel.quarantine_lane": (args: CoreValue[]) => {
      requireArity("spectral_channel.quarantine_lane", args, [1]);
      if (typeof args[0] !== "string") {
        throw new SpectralGapFrameError("INVALID_FRAME", "spectral_channel.quarantine_lane requires a reason string.");
      }
      return selectQuarantineLane(args[0] as QuarantineReason);
    },

    "spectral_channel.verify_queue": (args: CoreValue[]) => {
      requireArity("spectral_channel.verify_queue", args, [3]);
      const created = numericArg("spectral_channel.verify_queue", args[0]);
      const consumed = numericArg("spectral_channel.verify_queue", args[1]);
      const inFlight = numericArg("spectral_channel.verify_queue", args[2]);
      const res = verifyQueueConservation({ created, consumed, inFlight });
      return {
        profile: res.profile,
        valid: res.valid,
        deficit: Number.isNaN(res.deficit) ? null : res.deficit,
        reason: res.reason ?? null,
      };
    },

    "spectral_channel.storm_amplification": (args: CoreValue[]) => {
      requireArity("spectral_channel.storm_amplification", args, [2, 3]);
      const retryRatePerSec = numericArg("spectral_channel.storm_amplification", args[0]);
      const burstDepth = numericArg("spectral_channel.storm_amplification", args[1]);
      const couplingGain = args.length === 3 ? numericArg("spectral_channel.storm_amplification", args[2]) : undefined;
      return computeRetryStormAmplification({ retryRatePerSec, burstDepth, couplingGain });
    },
  });
}

export interface SpectralGapCoreOptions extends CoreOptions {
  /** Pre-built zero-copy LaneFrames bound into the WLS program's global scope by name. */
  frames?: Record<string, LaneFrame<HubActiveLaneId>>;
  /** Optional shared host if the caller wants to register frames ahead of time. */
  host?: WlsSpectralGapHost;
}

export interface SpectralGapExecutionResult {
  readonly vm: WlsCoreExecution;
  readonly host: WlsSpectralGapHost;
  resolveFrame<L extends HubActiveLaneId = HubActiveLaneId>(
    ref: CoreValue,
    expectedLaneId?: L,
  ): LaneFrame<L>;
}

/**
 * Runs a compiled `WLS-CORE-GAP/1` program with first-class spectral-gap
 * primitives and zero-copy `LaneFrame<L>` handle ownership.
 * Host capabilities may not shadow `spectral_gap.*` operations.
 */
export function runWlsSpectralGap(
  program: SpectralGapCoreProgram,
  options: SpectralGapCoreOptions = {},
): SpectralGapExecutionResult {
  if (!program || program.profile !== WLS_SPECTRAL_GAP_RUNTIME_PROFILE) {
    throw new Error("runWlsSpectralGap requires a compiled WLS-CORE-GAP/1 program");
  }
  const host = options.host ?? new WlsSpectralGapHost();
  const userCaps = options.capabilities ?? {};
  for (const name of Object.keys(userCaps)) {
    if (Object.prototype.hasOwnProperty.call(host.capabilities, name)) {
      throw new Error(`Host capability ${name} conflicts with a WLS-CORE-GAP/1 spectral-gap operation`);
    }
  }
  const globals: Record<string, CoreValue> = { ...(options.globals ?? {}) };
  for (const [name, frame] of Object.entries(options.frames ?? {})) {
    globals[name] = host.registerFrame(frame);
  }
  const capabilities = Object.assign(Object.create(null), userCaps, host.capabilities);
  const vm = new WlsCoreExecution(program.core, {
    ...options,
    globals,
    capabilities,
  }).run();

  return {
    vm,
    host,
    resolveFrame: <L extends HubActiveLaneId = HubActiveLaneId>(ref: CoreValue, expectedLaneId?: L) =>
      host.resolveFrame(ref, expectedLaneId),
  };
}
