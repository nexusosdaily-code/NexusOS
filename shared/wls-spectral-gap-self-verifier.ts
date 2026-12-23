// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * WLS-Native Spectral-Gap Self-Verifier (`WLS_SPECTRAL_GAP_SELF_VERIFIER/1`).
 *
 * Executes canonical WavelengthScript (`WLS-CORE-GAP/1`) verification programs
 * under strict compile-time static lane-brand checking (`WLS_SPECTRAL_LANE_CHECK/1`)
 * to validate:
 * - 51-bit IEEE-754 binary64 grid packing & bin boundaries across [380, 780) nm
 * - Exact 512.0 nm ULP exponent transition (e=8 -> e=9) inside Bin 42
 * - Fail-closed rejection of off-grid, half-ULP, guard-band, out-of-range,
 *   negative, +Infinity, and quiet-NaN IEEE-754 patterns
 * - Orthogonal lane isolation (compile-time and runtime) and zero-copy slicing
 * - Deterministic SHA-256 frame anchors and multi-frame Merkle roots
 * - 100% agreement on frozen `WLS_SPECTRAL_GAP_BIJECTION-KAT/1` golden vectors
 *
 * Architectural boundary:
 * - Strictly WLS-only inside WavelengthScript: zero Python, Rust, WebAssembly,
 *   Lean, or other foreign-language runtimes or dependencies.
 * - Leaves SHA-256-pinned Stage 1 files (`shared/wls-core-parser.ts`,
 *   `shared/wls-core-runtime.ts`, `shared/vm-security.ts`) and frozen 51-bit /
 *   59-bit wire encodings completely untouched.
 * - Verifies deterministic software encoding, lane isolation, and structural
 *   Merkle anchoring ONLY — never a cryptographic primitive.
 */

import {
  SpectralLaneTypeError,
  WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
  WLS_SPECTRAL_LANE_CHECK_PROFILE,
  compileWlsSpectralGapStrict,
  runWlsSpectralGap,
} from "./wls-spectral-gap-runtime";
import type { CoreValue } from "./wls-core-runtime";

export const WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE =
  "WLS_SPECTRAL_GAP_SELF_VERIFIER/1" as const;

const VECTOR_BATCH_SIZE = 12;
const TUPLE_BATCH_SIZE = 8;
const AUX_DOMAIN_BATCH_SIZE = 16;

/**
 * Canonical standalone `WLS-CORE-GAP/1` self-verifier program.
 * Requires zero host inputs, compiles under strict `WLS_SPECTRAL_LANE_CHECK/1`,
 * and returns a structured pass/fail audit record.
 */
export const WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE = `WLS-CORE-GAP/1
// Canonical WLS-Native Spectral-Gap Self-Verifier (WLS_SPECTRAL_GAP_SELF_VERIFIER/1)
// Zero foreign-language dependencies; executes strictly inside WLS-CORE-GAP/1.

// 1. 51-bit IEEE-754 grid packing & bin boundaries (Bins 0 and 127)
channel b0min := spectral_gap.pack(0, 0)
channel b0max := spectral_gap.pack(0, 17592186044415)
channel b127min := spectral_gap.pack(127, 0)
channel b127max := spectral_gap.pack(127, 17592186044415)

channel u0min := spectral_gap.unpack(b0min)
channel u0max := spectral_gap.unpack(b0max)
channel u127min := spectral_gap.unpack(b127min)
channel u127max := spectral_gap.unpack(b127max)

channel b0Ok := b0min == 380 and u0min.ieee754Hex == "4077c00000000000" and u0min.exponent == 8 and u0max.ieee754Hex == "4077dffffffffffe" and u0max.exponent == 8
channel b127Ok := b127min == 776.875 and u127min.ieee754Hex == "4088470000000000" and u127min.exponent == 9 and u127max.ieee754Hex == "408856ffffffffff" and u127max.exponent == 9
channel orderOk := spectral_gap.type(b0min) == "spectral_gap" and spectral_gap.compare(b0min, b0max) == -1 and spectral_gap.compare(b0max, b127min) == -1 and spectral_gap.compare(b127min, b127max) == -1
channel gridBoundariesOk := b0Ok and b127Ok and orderOk

// 2. Exact 512.0 nm ULP transition inside Bin 42 (exponent 8 -> exponent 9)
channel below512 := spectral_gap.pack(42, 6597069766655)
channel at512 := spectral_gap.pack(42, 6597069766656)
channel above512 := spectral_gap.pack(42, 6597069766657)

channel uBelow := spectral_gap.unpack(below512)
channel uAt := spectral_gap.unpack(at512)
channel uAbove := spectral_gap.unpack(above512)

channel ulpBelowOk := uBelow.bin == 42 and uBelow.exponent == 8 and uBelow.ieee754Hex == "407ffffffffffffe"
channel ulpAtOk := at512 == 512 and uAt.bin == 42 and uAt.exponent == 9 and uAt.ieee754Hex == "4080000000000000"
channel ulpAboveOk := uAbove.bin == 42 and uAbove.exponent == 9 and uAbove.ieee754Hex == "4080000000000001"
channel ulpOrderOk := spectral_gap.compare(below512, at512) == -1 and spectral_gap.compare(at512, above512) == -1
channel ulp512TransitionOk := ulpBelowOk and ulpAtOk and ulpAboveOk and ulpOrderOk

// 3. Fail-closed rejection of off-grid, half-ULP, guard-band, out-of-range, & non-finite inputs
channel negHalfUlp := !spectral_gap.is_valid_hex("4077c00000000001") and !spectral_gap.is_valid_hex("407fffffffffffff")
channel negGuard := !spectral_gap.is_valid_hex("4077e00000000000") and !spectral_gap.is_valid_hex("40800e0000000000")
channel negRange := !spectral_gap.is_valid_hex("4077bfffffffffff") and !spectral_gap.is_valid_hex("4088600000000000") and !spectral_gap.is_valid_hex("c077c00000000000")
channel negNonFinite := !spectral_gap.is_valid_hex("7ff0000000000000") and !spectral_gap.is_valid_hex("7ff8000000000000")
channel negNumeric := !spectral_gap.is_valid(382.5) and !spectral_gap.is_valid(780) and !spectral_gap.is_valid(379.999)
channel negativeRejectionsOk := negHalfUlp and negGuard and negRange and negNonFinite and negNumeric

// 4. Strictly lane-typed orthogonal frames (Messaging=1, P2P=2, Vault=4, Receipt=5)
channel msgFrame := spectral_gap.encode_text(1, "Kia ora", "private")
channel p2pFrame := spectral_gap.encode_text(2, "chunk-0", "private")
channel vaultFrame := spectral_gap.encode_text(4, "vault-1", "private")
channel receiptFrame := spectral_gap.encode_text(5, "rcpt-01", "private")

channel msgChecked := spectral_gap.assert_lane(msgFrame, 1)
channel msgSlice := spectral_gap.slice(msgChecked, 0, 3)

channel laneMsgOk := spectral_gap.type(msgFrame) == "lane_frame" and spectral_gap.decode_text(msgChecked, 1) == "Kia ora" and spectral_gap.decode_text(msgSlice, 1) == "Kia" and spectral_gap.compare(msgFrame, msgChecked) == 0
channel laneOtherOk := spectral_gap.decode_text(p2pFrame, 2) == "chunk-0" and spectral_gap.decode_text(vaultFrame, 4) == "vault-1" and spectral_gap.decode_text(receiptFrame, 5) == "rcpt-01"
channel laneIsolationOk := laneMsgOk and laneOtherOk

// 5. Deterministic SHA-256 frame anchors & multi-frame Merkle root
channel anchorMsg := spectral_gap.anchor(msgFrame)
channel anchorMsgRepeat := spectral_gap.anchor(msgChecked)
channel rootA := spectral_gap.merkle_root(msgFrame, p2pFrame, vaultFrame, receiptFrame)
channel rootB := spectral_gap.merkle_root(msgChecked, p2pFrame, vaultFrame, receiptFrame)
channel rootSwapped := spectral_gap.merkle_root(p2pFrame, msgFrame, vaultFrame, receiptFrame)

channel merkleAnchorsOk := anchorMsg == anchorMsgRepeat and anchorMsg == msgFrame.anchor and rootA == rootB and rootA != rootSwapped

// 6. 59-bit tuple, auxiliary-byte (0..199 vs 200..255), and 9-byte tuple bijection checks
channel aux0 := spectral_gap.unpack_aux_byte(0)
channel aux199 := spectral_gap.unpack_aux_byte(199)
channel auxBoundsOk := spectral_gap.is_valid_aux_byte(0) and aux0.oam == 0 and aux0.pol == "H" and aux0.dir == "+k" and spectral_gap.is_valid_aux_byte(199) and aux199.oam == 49 and aux199.pol == "V" and aux199.dir == "-k"
channel auxNegOk := !spectral_gap.is_valid_aux_byte(200) and !spectral_gap.is_valid_aux_byte(255) and !spectral_gap.is_valid_aux_byte(-1)

channel t59Min := spectral_gap.unpack_tuple59_hex("000000000000000")
channel t59Max := spectral_gap.unpack_tuple59_hex("7ffffffffffffc7")
channel tBytesMin := spectral_gap.unpack_tuple_bytes_hex("0000000000c0774000")
channel tBytesMax := spectral_gap.unpack_tuple_bytes_hex("ffffffffff568840c7")
channel tuplePosOk := t59Min.bin == 0 and t59Min.auxByte == 0 and t59Min.tupleBytesHex == "0000000000c0774000" and t59Max.bin == 127 and t59Max.auxByte == 199 and t59Max.tupleBytesHex == "ffffffffff568840c7" and tBytesMin.packed59Hex == "000000000000000" and tBytesMax.packed59Hex == "7ffffffffffffc7"
channel tupleNegOk := !spectral_gap.is_valid_tuple59_hex("0000000000000c8") and !spectral_gap.is_valid_tuple59_hex("0800000000000000") and !spectral_gap.is_valid_tuple_bytes_hex("0000000000c07740c8") and !spectral_gap.is_valid_tuple_bytes_hex("0100000000c0774000")
channel tupleBijectionOk := auxBoundsOk and auxNegOk and tuplePosOk and tupleNegOk

channel checksPassed := 0
resonate when gridBoundariesOk { checksPassed := checksPassed + 1 }
resonate when ulp512TransitionOk { checksPassed := checksPassed + 1 }
resonate when negativeRejectionsOk { checksPassed := checksPassed + 1 }
resonate when laneIsolationOk { checksPassed := checksPassed + 1 }
resonate when merkleAnchorsOk { checksPassed := checksPassed + 1 }
resonate when tupleBijectionOk { checksPassed := checksPassed + 1 }

channel passed := checksPassed == 6
channel audit := {
  profile: "WLS_SPECTRAL_GAP_SELF_VERIFIER/1",
  passed: passed,
  gridBoundariesOk: gridBoundariesOk,
  ulp512TransitionOk: ulp512TransitionOk,
  negativeRejectionsOk: negativeRejectionsOk,
  laneIsolationOk: laneIsolationOk,
  merkleAnchorsOk: merkleAnchorsOk,
  tupleBijectionOk: tupleBijectionOk,
  merkleRoot: rootA,
  checksPassed: checksPassed,
  checksTotal: 6
}
emit audit
collapse audit
`;

/**
 * Parameterized `WLS-CORE-GAP/1` verifier program for frozen golden wavelength
 * vector batches. Receives `vectors` (array of `{ bin, gapValue, lambdaNm,
 * ieee754Hex, wavelength51Hex, exponent }`), `checkMonotonic` (boolean), and
 * `prevNm` (number) as host globals.
 */
export const WLS_SPECTRAL_GAP_VECTOR_BATCH_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel checkedCount := 0
channel passedCount := 0
channel failedCount := 0
channel lastNm := prevNm

propagate over vectors {
  channel packed := spectral_gap.pack(item.bin, item.gapValue)
  channel u := spectral_gap.unpack(packed)
  channel uh := spectral_gap.unpack_hex(item.ieee754Hex)
  channel expOk := item.exponent == 0 or u.exponent == item.exponent
  channel hex51Ok := item.wavelength51Hex == "" or u.wavelength51Hex == item.wavelength51Hex
  channel monoOk := !checkMonotonic or packed > lastNm
  channel validOk := spectral_gap.is_valid(packed) and spectral_gap.is_valid_hex(item.ieee754Hex) and packed == item.lambdaNm
  channel unpackOk := u.bin == item.bin and u.gapValue == item.gapValue and u.ieee754Hex == item.ieee754Hex
  channel hexUnpackOk := uh.bin == item.bin and uh.gapValue == item.gapValue and uh.wavelengthNm == item.lambdaNm
  channel ok := validOk and unpackOk and hexUnpackOk and expOk and hex51Ok and monoOk
  checkedCount := checkedCount + 1
  resonate when ok { passedCount := passedCount + 1 }
  resonate when !ok { failedCount := failedCount + 1 }
  lastNm := packed
}

collapse {
  passed: failedCount == 0 and checkedCount == vectors.length,
  checkedCount: checkedCount,
  passedCount: passedCount,
  failedCount: failedCount,
  lastNm: lastNm
}
`;

/**
 * Parameterized `WLS-CORE-GAP/1` negative-vector batch verifier.
 * Confirms every IEEE-754 hex pattern in `hexes` is rejected by
 * `spectral_gap.is_valid_hex`.
 */
export const WLS_SPECTRAL_GAP_NEGATIVE_BATCH_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel rejectedCount := 0
channel unexpectedAcceptCount := 0

propagate over hexes {
  channel valid := spectral_gap.is_valid_hex(item)
  resonate when !valid { rejectedCount := rejectedCount + 1 }
  resonate when valid { unexpectedAcceptCount := unexpectedAcceptCount + 1 }
}

collapse {
  passed: unexpectedAcceptCount == 0 and rejectedCount == hexes.length,
  rejectedCount: rejectedCount,
  unexpectedAcceptCount: unexpectedAcceptCount
}
`;

/**
 * Fail-closed runtime probe in `WLS-CORE-GAP/1`: invokes `spectral_gap.unpack_hex(hex)`
 * so any invalid or off-grid IEEE-754 bit pattern must halt the VM with an error.
 */
export const WLS_SPECTRAL_GAP_FAIL_CLOSED_PROBE_SOURCE = `WLS-CORE-GAP/1
collapse spectral_gap.unpack_hex(hex)
`;

/**
 * Parameterized `WLS-CORE-GAP/1` auxiliary-byte domain verifier.
 * Confirms every integer 0..199 is accepted and round-trips `(oam, polBit, dirBit)`
 * while every reserved byte 200..255 is rejected.
 */
export const WLS_SPECTRAL_GAP_AUX_DOMAIN_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel checkedCount := 0
channel validAcceptedCount := 0
channel reservedRejectedCount := 0
channel failedCount := 0

propagate over auxBytes {
  channel isValid := spectral_gap.is_valid_aux_byte(item)
  channel expectValid := item >= 0 and item <= 199
  resonate when expectValid {
    channel ok := false
    resonate when isValid {
      channel u := spectral_gap.unpack_aux_byte(item)
      channel rebuilt := u.oam * 4 + u.polBit * 2 + u.dirBit
      ok := u.oam >= 0 and u.oam <= 49 and rebuilt == item
    }
    resonate when ok { validAcceptedCount := validAcceptedCount + 1 }
    resonate when !ok { failedCount := failedCount + 1 }
  }
  resonate when !expectValid {
    resonate when !isValid { reservedRejectedCount := reservedRejectedCount + 1 }
    resonate when isValid { failedCount := failedCount + 1 }
  }
  checkedCount := checkedCount + 1
}

collapse {
  passed: failedCount == 0 and checkedCount == auxBytes.length,
  checkedCount: checkedCount,
  validAcceptedCount: validAcceptedCount,
  reservedRejectedCount: reservedRejectedCount,
  failedCount: failedCount
}
`;

/**
 * Parameterized `WLS-CORE-GAP/1` positive tuple batch verifier.
 * Validates auxiliary-byte, 59-bit packed hex, and 9-byte binary hex bijection
 * for every golden tuple vector inside `WLS-CORE-GAP/1`.
 */
export const WLS_SPECTRAL_GAP_TUPLE_BATCH_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel checkedCount := 0
channel passedCount := 0
channel failedCount := 0

propagate over tuples {
  channel auxValid := spectral_gap.is_valid_aux_byte(item.auxByte)
  channel t59Valid := spectral_gap.is_valid_tuple59_hex(item.packed59Hex)
  channel tBytesValid := spectral_gap.is_valid_tuple_bytes_hex(item.tupleBytesHex)

  channel uAux := spectral_gap.unpack_aux_byte(item.auxByte)
  channel u59 := spectral_gap.unpack_tuple59_hex(item.packed59Hex)
  channel uBytes := spectral_gap.unpack_tuple_bytes_hex(item.tupleBytesHex)

  channel auxOk := auxValid and uAux.oam == item.oam and uAux.pol == item.pol and uAux.dir == item.dir
  channel t59Ok := t59Valid and u59.bin == item.bin and u59.gapValue == item.gapValue and u59.lambdaNm == item.lambdaNm and u59.ieee754Hex == item.ieee754Hex and u59.oam == item.oam and u59.pol == item.pol and u59.dir == item.dir and u59.auxByte == item.auxByte and u59.packed59Hex == item.packed59Hex and u59.tupleBytesHex == item.tupleBytesHex
  channel tBytesOk := tBytesValid and uBytes.bin == item.bin and uBytes.gapValue == item.gapValue and uBytes.lambdaNm == item.lambdaNm and uBytes.ieee754Hex == item.ieee754Hex and uBytes.oam == item.oam and uBytes.pol == item.pol and uBytes.dir == item.dir and uBytes.auxByte == item.auxByte and uBytes.packed59Hex == item.packed59Hex and uBytes.tupleBytesHex == item.tupleBytesHex

  channel ok := auxOk and t59Ok and tBytesOk
  checkedCount := checkedCount + 1
  resonate when ok { passedCount := passedCount + 1 }
  resonate when !ok { failedCount := failedCount + 1 }
}

collapse {
  passed: failedCount == 0 and checkedCount == tuples.length,
  checkedCount: checkedCount,
  passedCount: passedCount,
  failedCount: failedCount
}
`;

/**
 * Parameterized `WLS-CORE-GAP/1` `WLSHT001` binary frame buffer verifier.
 */
export const WLS_SPECTRAL_GAP_FRAME_BUFFER_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel valid := spectral_gap.is_valid_tuple_frame_hex(bufferHex)
channel decoded := spectral_gap.unpack_tuple_frame_hex(bufferHex)
channel headerOk := valid and decoded.tupleCount == expectedTupleCount and decoded.stride == expectedStride and decoded.byteLength == expectedByteLength and decoded.anchorSha256 == expectedAnchorSha256

channel summary := ""
channel lastNm := 0
channel monoOk := true
channel tupleCountSeen := 0

propagate over decoded.tuples {
  resonate when item.lambdaNm <= lastNm { monoOk := false }
  lastNm := item.lambdaNm
  summary := summary + "|" + item.ieee754Hex + ":" + item.packed59Hex + ":" + item.tupleBytesHex
  tupleCountSeen := tupleCountSeen + 1
}

channel passed := headerOk and monoOk and tupleCountSeen == expectedTupleCount and summary == expectedSummary

collapse {
  passed: passed,
  tupleCount: tupleCountSeen,
  anchorSha256: decoded.anchorSha256
}
`;

/**
 * Parameterized `WLS-CORE-GAP/1` negative tuple/frame batch verifier.
 * Confirms every negative `auxByte`, `packed59Hex`, `tupleBytesHex`, and
 * `frameBufferHex` vector is rejected by its corresponding `spectral_gap.is_valid_*` builtin.
 */
export const WLS_SPECTRAL_GAP_NEGATIVE_TUPLE_BATCH_VERIFIER_SOURCE = `WLS-CORE-GAP/1
channel auxRejected := 0
channel packed59Rejected := 0
channel tupleBytesRejected := 0
channel frameBufferRejected := 0
channel unexpectedAcceptCount := 0

propagate over auxBytes {
  channel valid := spectral_gap.is_valid_aux_byte(item)
  resonate when !valid { auxRejected := auxRejected + 1 }
  resonate when valid { unexpectedAcceptCount := unexpectedAcceptCount + 1 }
}

propagate over packed59Hexes {
  channel valid := spectral_gap.is_valid_tuple59_hex(item)
  resonate when !valid { packed59Rejected := packed59Rejected + 1 }
  resonate when valid { unexpectedAcceptCount := unexpectedAcceptCount + 1 }
}

propagate over tupleBytesHexes {
  channel valid := spectral_gap.is_valid_tuple_bytes_hex(item)
  resonate when !valid { tupleBytesRejected := tupleBytesRejected + 1 }
  resonate when valid { unexpectedAcceptCount := unexpectedAcceptCount + 1 }
}

propagate over frameBufferHexes {
  channel valid := spectral_gap.is_valid_tuple_frame_hex(item)
  resonate when !valid { frameBufferRejected := frameBufferRejected + 1 }
  resonate when valid { unexpectedAcceptCount := unexpectedAcceptCount + 1 }
}

collapse {
  passed: unexpectedAcceptCount == 0 and auxRejected == auxBytes.length and packed59Rejected == packed59Hexes.length and tupleBytesRejected == tupleBytesHexes.length and frameBufferRejected == frameBufferHexes.length,
  auxRejected: auxRejected,
  packed59Rejected: packed59Rejected,
  tupleBytesRejected: tupleBytesRejected,
  frameBufferRejected: frameBufferRejected,
  unexpectedAcceptCount: unexpectedAcceptCount
}
`;

export const WLS_SPECTRAL_GAP_FAIL_CLOSED_AUX_PROBE_SOURCE = `WLS-CORE-GAP/1
collapse spectral_gap.unpack_aux_byte(auxByte)
`;

export const WLS_SPECTRAL_GAP_FAIL_CLOSED_TUPLE59_PROBE_SOURCE = `WLS-CORE-GAP/1
collapse spectral_gap.unpack_tuple59_hex(hex)
`;

export const WLS_SPECTRAL_GAP_FAIL_CLOSED_TUPLE_BYTES_PROBE_SOURCE = `WLS-CORE-GAP/1
collapse spectral_gap.unpack_tuple_bytes_hex(hex)
`;

export const WLS_SPECTRAL_GAP_FAIL_CLOSED_FRAME_PROBE_SOURCE = `WLS-CORE-GAP/1
collapse spectral_gap.unpack_tuple_frame_hex(hex)
`;

const COMPILE_TIME_NEGATIVE_PROBES: readonly {
  readonly label: string;
  readonly expectedCode: string;
  readonly source: string;
}[] = Object.freeze([
  {
    label: "cross-lane-decode-messaging-to-receipt",
    expectedCode: "CROSS_LANE_MISMATCH",
    source: `WLS-CORE-GAP/1
channel msg := spectral_gap.encode_text(1, "Send 5000 sats")
collapse spectral_gap.decode_text(msg, 5)`,
  },
  {
    label: "cross-lane-compare-messaging-vs-vault",
    expectedCode: "CROSS_LANE_MISMATCH",
    source: `WLS-CORE-GAP/1
channel a := spectral_gap.encode_text(1, "alpha")
channel b := spectral_gap.encode_text(4, "alpha")
collapse spectral_gap.compare(a, b)`,
  },
  {
    label: "reserved-lane-7-rejected",
    expectedCode: "RESERVED_LANE",
    source: `WLS-CORE-GAP/1
collapse spectral_gap.encode_text(7, "reserved")`,
  },
  {
    label: "non-text-lane-0-rejected",
    expectedCode: "NON_TEXT_LANE",
    source: `WLS-CORE-GAP/1
collapse spectral_gap.encode_text(0, "key-control")`,
  },
  {
    label: "branch-ambiguous-lane-widening-rejected",
    expectedCode: "AMBIGUOUS_LANE_BRANCH",
    source: `WLS-CORE-GAP/1
channel frame := spectral_gap.encode_text(1, "msg")
resonate when 1 == 1 {
  frame := spectral_gap.encode_text(5, "receipt")
}
collapse spectral_gap.decode_text(frame, 1)`,
  },
]);

export interface WlsStandaloneSelfAuditResult {
  readonly profile: typeof WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE;
  readonly runtimeProfile: typeof WLS_SPECTRAL_GAP_RUNTIME_PROFILE;
  readonly laneCheckProfile: typeof WLS_SPECTRAL_LANE_CHECK_PROFILE;
  readonly passed: boolean;
  readonly gridBoundariesOk: boolean;
  readonly ulp512TransitionOk: boolean;
  readonly negativeRejectionsOk: boolean;
  readonly laneIsolationOk: boolean;
  readonly merkleAnchorsOk: boolean;
  readonly tupleBijectionOk: boolean;
  readonly merkleRoot: string;
  readonly checksPassed: number;
  readonly checksTotal: number;
  readonly cycleCount: number;
  readonly staticLaneDiagnostics: number;
}

export interface WlsNativeSelfVerifierReport {
  readonly profile: typeof WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE;
  readonly runtimeProfile: typeof WLS_SPECTRAL_GAP_RUNTIME_PROFILE;
  readonly laneCheckProfile: typeof WLS_SPECTRAL_LANE_CHECK_PROFILE;
  readonly passed: boolean;
  readonly standaloneAudit: WlsStandaloneSelfAuditResult;
  readonly binBoundaryCount: number;
  readonly ulp512TransitionCount: number;
  readonly tupleWavelengthCount: number;
  readonly frameWavelengthCount: number;
  readonly auxByteDomainCount: number;
  readonly negativeHexRejectionCount: number;
  readonly negativeAuxByteRejectionCount: number;
  readonly negativePacked59RejectionCount: number;
  readonly negativeTupleBytesRejectionCount: number;
  readonly negativeFrameBufferRejectionCount: number;
  readonly negativeRejectionCount: number;
  readonly compileTimeLaneRejectionCount: number;
  readonly totalVectorsVerified: number;
}

export class WlsNativeSelfVerifierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WlsNativeSelfVerifierError";
  }
}

/**
 * Compiles and executes the canonical standalone `WLS-CORE-GAP/1` self-verifier
 * under strict compile-time static lane-brand checking.
 */
export function runWlsSpectralGapStandaloneSelfVerifier(): WlsStandaloneSelfAuditResult {
  const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_SELF_VERIFIER_SOURCE);
  const { vm } = runWlsSpectralGap(compiled);
  if (vm.error !== null) {
    throw new WlsNativeSelfVerifierError(`WLS standalone self-verifier halted with error: ${vm.error}`);
  }
  if (!vm.result || typeof vm.result !== "object" || Array.isArray(vm.result)) {
    throw new WlsNativeSelfVerifierError("WLS standalone self-verifier returned an unexpected non-record result.");
  }
  const r = vm.result as Record<string, CoreValue>;
  return Object.freeze({
    profile: WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
    runtimeProfile: WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
    laneCheckProfile: WLS_SPECTRAL_LANE_CHECK_PROFILE,
    passed: r.passed === true,
    gridBoundariesOk: r.gridBoundariesOk === true,
    ulp512TransitionOk: r.ulp512TransitionOk === true,
    negativeRejectionsOk: r.negativeRejectionsOk === true,
    laneIsolationOk: r.laneIsolationOk === true,
    merkleAnchorsOk: r.merkleAnchorsOk === true,
    tupleBijectionOk: r.tupleBijectionOk === true,
    merkleRoot: String(r.merkleRoot ?? ""),
    checksPassed: Number(r.checksPassed ?? 0),
    checksTotal: Number(r.checksTotal ?? 0),
    cycleCount: vm.cycleCount,
    staticLaneDiagnostics: compiled.laneCheck.diagnostics.length,
  });
}

interface NormalizedWavelengthVector {
  readonly [key: string]: CoreValue;
  readonly bin: number;
  readonly gapValue: number;
  readonly lambdaNm: number;
  readonly ieee754Hex: string;
  readonly wavelength51Hex: string;
  readonly exponent: number;
}

interface NormalizedTupleVector {
  readonly [key: string]: CoreValue;
  readonly bin: number;
  readonly gapValue: number;
  readonly lambdaNm: number;
  readonly ieee754Hex: string;
  readonly oam: number;
  readonly pol: string;
  readonly dir: string;
  readonly auxByte: number;
  readonly packed59Hex: string;
  readonly tupleBytesHex: string;
}

function normalizeWavelengthVector(raw: Record<string, unknown>, label: string): NormalizedWavelengthVector {
  const bin = Number(raw.bin);
  const gapValue = Number(raw.gapValueDec);
  const lambdaNm = Number(raw.lambdaNm);
  const ieee754Hex = typeof raw.ieee754Hex === "string" ? raw.ieee754Hex.toLowerCase() : "";
  const wavelength51Hex =
    typeof raw.wavelength51Hex === "string" ? raw.wavelength51Hex.toLowerCase() : "";
  const exponent = typeof raw.exponent === "number" ? raw.exponent : 0;

  if (!Number.isSafeInteger(bin) || !Number.isSafeInteger(gapValue) || !Number.isFinite(lambdaNm)) {
    throw new WlsNativeSelfVerifierError(`${label}: invalid numeric coordinate fields.`);
  }
  if (!/^[0-9a-f]{16}$/.test(ieee754Hex)) {
    throw new WlsNativeSelfVerifierError(`${label}: invalid ieee754Hex.`);
  }
  return { bin, gapValue, lambdaNm, ieee754Hex, wavelength51Hex, exponent };
}

function normalizeTupleVector(raw: Record<string, unknown>, label: string): NormalizedTupleVector {
  const base = normalizeWavelengthVector(raw, label);
  const oam = Number(raw.oam);
  const pol = typeof raw.pol === "string" ? raw.pol : "";
  const dir = typeof raw.dir === "string" ? raw.dir : "";
  const auxByte = Number(raw.auxByte);
  const packed59Hex = typeof raw.packed59Hex === "string" ? raw.packed59Hex.toLowerCase() : "";
  const tupleBytesHex = typeof raw.tupleBytesHex === "string" ? raw.tupleBytesHex.toLowerCase() : "";

  if (!Number.isSafeInteger(oam) || !Number.isSafeInteger(auxByte)) {
    throw new WlsNativeSelfVerifierError(`${label}: invalid numeric tuple mode fields.`);
  }
  if (!/^[0-9a-f]{15}$/.test(packed59Hex)) {
    throw new WlsNativeSelfVerifierError(`${label}: invalid packed59Hex.`);
  }
  if (!/^[0-9a-f]{18}$/.test(tupleBytesHex)) {
    throw new WlsNativeSelfVerifierError(`${label}: invalid tupleBytesHex.`);
  }
  return {
    bin: base.bin,
    gapValue: base.gapValue,
    lambdaNm: base.lambdaNm,
    ieee754Hex: base.ieee754Hex,
    oam,
    pol,
    dir,
    auxByte,
    packed59Hex,
    tupleBytesHex,
  };
}

function verifyVectorBatchListInWls(
  vectors: readonly NormalizedWavelengthVector[],
  checkMonotonic: boolean,
  sectionName: string,
): number {
  const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_VECTOR_BATCH_VERIFIER_SOURCE);
  let prevNm = 0;
  let totalVerified = 0;

  for (let offset = 0; offset < vectors.length; offset += VECTOR_BATCH_SIZE) {
    const batch = vectors.slice(offset, offset + VECTOR_BATCH_SIZE);
    const { vm } = runWlsSpectralGap(compiled, {
      globals: {
        vectors: batch as unknown as CoreValue[],
        checkMonotonic,
        prevNm,
      },
    });
    if (vm.error !== null) {
      throw new WlsNativeSelfVerifierError(
        `${sectionName}[${offset}..${offset + batch.length - 1}] failed in WLS VM: ${vm.error}`,
      );
    }
    const res = vm.result as Record<string, CoreValue> | null;
    if (!res || res.passed !== true || res.failedCount !== 0 || res.checkedCount !== batch.length) {
      throw new WlsNativeSelfVerifierError(
        `${sectionName}[${offset}..${offset + batch.length - 1}] did not pass WLS verification (${JSON.stringify(res)}).`,
      );
    }
    prevNm = Number(res.lastNm);
    totalVerified += Number(res.passedCount);
  }

  return totalVerified;
}

function verifyAuxByteDomainInWls(): number {
  const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_AUX_DOMAIN_VERIFIER_SOURCE);
  const allAuxBytes = Array.from({ length: 256 }, (_, i) => i);
  let checkedTotal = 0;
  let validTotal = 0;
  let reservedTotal = 0;

  for (let offset = 0; offset < allAuxBytes.length; offset += AUX_DOMAIN_BATCH_SIZE) {
    const batch = allAuxBytes.slice(offset, offset + AUX_DOMAIN_BATCH_SIZE);
    const { vm } = runWlsSpectralGap(compiled, {
      globals: { auxBytes: batch },
    });
    if (vm.error !== null) {
      throw new WlsNativeSelfVerifierError(
        `auxByteDomain[${offset}..${offset + batch.length - 1}] failed in WLS VM: ${vm.error}`,
      );
    }
    const res = vm.result as Record<string, CoreValue> | null;
    if (!res || res.passed !== true || res.failedCount !== 0 || res.checkedCount !== batch.length) {
      throw new WlsNativeSelfVerifierError(
        `auxByteDomain[${offset}..${offset + batch.length - 1}] did not pass WLS verification (${JSON.stringify(res)}).`,
      );
    }
    checkedTotal += Number(res.checkedCount);
    validTotal += Number(res.validAcceptedCount);
    reservedTotal += Number(res.reservedRejectedCount);
  }

  if (checkedTotal !== 256 || validTotal !== 200 || reservedTotal !== 56) {
    throw new WlsNativeSelfVerifierError(
      `auxByteDomain mismatch: checked=${checkedTotal}, valid=${validTotal}, reserved=${reservedTotal}.`,
    );
  }
  return checkedTotal;
}

function verifyTupleBatchListInWls(
  tuples: readonly NormalizedTupleVector[],
  sectionName: string,
): number {
  const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_TUPLE_BATCH_VERIFIER_SOURCE);
  let totalVerified = 0;

  for (let offset = 0; offset < tuples.length; offset += TUPLE_BATCH_SIZE) {
    const batch = tuples.slice(offset, offset + TUPLE_BATCH_SIZE);
    const { vm } = runWlsSpectralGap(compiled, {
      globals: { tuples: batch as unknown as CoreValue[] },
    });
    if (vm.error !== null) {
      throw new WlsNativeSelfVerifierError(
        `${sectionName}[${offset}..${offset + batch.length - 1}] failed in WLS VM: ${vm.error}`,
      );
    }
    const res = vm.result as Record<string, CoreValue> | null;
    if (!res || res.passed !== true || res.failedCount !== 0 || res.checkedCount !== batch.length) {
      throw new WlsNativeSelfVerifierError(
        `${sectionName}[${offset}..${offset + batch.length - 1}] did not pass WLS tuple verification (${JSON.stringify(res)}).`,
      );
    }
    totalVerified += Number(res.passedCount);
  }

  return totalVerified;
}

function verifyFrameBufferInWls(
  frameVectorRaw: Record<string, unknown>,
  expectedTuples: readonly NormalizedTupleVector[],
): void {
  const bufferHex = typeof frameVectorRaw.bufferHex === "string" ? frameVectorRaw.bufferHex.toLowerCase() : "";
  const expectedTupleCount = Number(frameVectorRaw.tupleCount);
  const expectedStride = Number(frameVectorRaw.stride);
  const expectedByteLength = Number(frameVectorRaw.bufferByteLength);
  const expectedAnchorSha256 =
    typeof frameVectorRaw.anchorSha256 === "string" ? frameVectorRaw.anchorSha256.toLowerCase() : "";

  if (
    bufferHex.length === 0 ||
    !Number.isSafeInteger(expectedTupleCount) ||
    !Number.isSafeInteger(expectedStride) ||
    !Number.isSafeInteger(expectedByteLength) ||
    !/^[0-9a-f]{64}$/.test(expectedAnchorSha256)
  ) {
    throw new WlsNativeSelfVerifierError("frameVector is missing required WLSHT001 metadata fields.");
  }

  const expectedSummary = expectedTuples
    .map((t) => `|${t.ieee754Hex}:${t.packed59Hex}:${t.tupleBytesHex}`)
    .join("");

  const compiled = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FRAME_BUFFER_VERIFIER_SOURCE);
  const { vm } = runWlsSpectralGap(compiled, {
    globals: {
      bufferHex,
      expectedTupleCount,
      expectedStride,
      expectedByteLength,
      expectedAnchorSha256,
      expectedSummary,
    },
  });
  if (vm.error !== null) {
    throw new WlsNativeSelfVerifierError(`frameVector WLSHT001 verification failed in WLS VM: ${vm.error}`);
  }
  const res = vm.result as Record<string, CoreValue> | null;
  if (!res || res.passed !== true || res.tupleCount !== expectedTupleCount) {
    throw new WlsNativeSelfVerifierError(
      `frameVector WLSHT001 verification did not pass inside WLS (${JSON.stringify(res)}).`,
    );
  }
}

/**
 * Feeds the frozen `WLS_SPECTRAL_GAP_BIJECTION-KAT/1` golden vector document
 * and negative cases directly into the WLS-native `WLS-CORE-GAP/1` verifier
 * programs, returning an inspectable pass/fail audit report.
 */
export function verifyGoldenBijectionVectorsInWls(doc: unknown): WlsNativeSelfVerifierReport {
  if (!doc || typeof doc !== "object") {
    throw new WlsNativeSelfVerifierError("Golden vector document must be an object.");
  }
  const v = doc as Record<string, unknown>;
  if (v.format !== "WLS_SPECTRAL_GAP_BIJECTION-KAT/1") {
    throw new WlsNativeSelfVerifierError(`Unsupported golden vector format: ${String(v.format)}`);
  }

  const binVectorsRaw = v.binBoundaryVectors;
  const ulpVectorsRaw = v.ulp512TransitionVectors;
  const tupleVectorsRaw = v.tupleVectors;
  const frameVectorRaw = v.frameVector as Record<string, unknown> | undefined;
  const negativeVectorsRaw = v.negativeVectors;

  if (
    !Array.isArray(binVectorsRaw) ||
    !Array.isArray(ulpVectorsRaw) ||
    !Array.isArray(tupleVectorsRaw) ||
    !frameVectorRaw ||
    !Array.isArray(frameVectorRaw.tuples) ||
    !Array.isArray(negativeVectorsRaw)
  ) {
    throw new WlsNativeSelfVerifierError("Golden vector document is missing required vector sections.");
  }

  // 1. Run canonical standalone self-verifier
  const standaloneAudit = runWlsSpectralGapStandaloneSelfVerifier();
  if (!standaloneAudit.passed) {
    throw new WlsNativeSelfVerifierError(
      `Standalone WLS self-verifier failed (${standaloneAudit.checksPassed}/${standaloneAudit.checksTotal}).`,
    );
  }

  // 2. Verify all 256 bin boundary vectors (strictly monotonic across all 128 bins)
  const binVectors = binVectorsRaw.map((entry, idx) =>
    normalizeWavelengthVector(entry as Record<string, unknown>, `binBoundaryVectors[${idx}]`),
  );
  const binBoundaryCount = verifyVectorBatchListInWls(binVectors, true, "binBoundaryVectors");

  // 3. Verify all 7 512 nm ULP transition vectors (strictly monotonic across exp 8 -> exp 9)
  const ulpVectors = ulpVectorsRaw.map((entry, idx) =>
    normalizeWavelengthVector(entry as Record<string, unknown>, `ulp512TransitionVectors[${idx}]`),
  );
  const ulp512TransitionCount = verifyVectorBatchListInWls(
    ulpVectors,
    true,
    "ulp512TransitionVectors",
  );

  // 4. Exhaustively verify the 0..199 valid vs 200..255 reserved auxiliary-byte domain inside WLS
  const auxByteDomainCount = verifyAuxByteDomainInWls();

  // 5. Verify all 38 tuple vectors (wavelengths + auxByte + 59-bit + 9-byte bijection)
  const tupleWavelengthVectors = tupleVectorsRaw.map((entry, idx) =>
    normalizeWavelengthVector(entry as Record<string, unknown>, `tupleVectors[${idx}]`),
  );
  const tupleWavelengthCount = verifyVectorBatchListInWls(tupleWavelengthVectors, false, "tupleVectors");
  const normalizedTuples = tupleVectorsRaw.map((entry, idx) =>
    normalizeTupleVector(entry as Record<string, unknown>, `tupleVectors[${idx}]`),
  );
  verifyTupleBatchListInWls(normalizedTuples, "tupleVectors.tuples");

  // 6. Verify all 4 frame tuples (strictly monotonic wavelengths + auxByte/59-bit/9-byte + WLSHT001 binary buffer)
  const frameWavelengthVectors = (frameVectorRaw.tuples as Record<string, unknown>[]).map((entry, idx) =>
    normalizeWavelengthVector(entry, `frameVector.tuples[${idx}]`),
  );
  const frameWavelengthCount = verifyVectorBatchListInWls(frameWavelengthVectors, true, "frameVector.tuples");
  const normalizedFrameTuples = (frameVectorRaw.tuples as Record<string, unknown>[]).map((entry, idx) =>
    normalizeTupleVector(entry, `frameVector.tuples[${idx}]`),
  );
  verifyTupleBatchListInWls(normalizedFrameTuples, "frameVector.tuples.bijection");
  verifyFrameBufferInWls(frameVectorRaw, normalizedFrameTuples);

  // 7. Partition all negative vectors by kind (fail closed on any unknown kind)
  const negativeHexes: string[] = [];
  const negativeAuxBytes: number[] = [];
  const negativePacked59Hexes: string[] = [];
  const negativeTupleBytesHexes: string[] = [];
  const negativeFrameBufferHexes: string[] = [];

  for (let i = 0; i < negativeVectorsRaw.length; i++) {
    const entry = negativeVectorsRaw[i];
    if (!entry || typeof entry !== "object") {
      throw new WlsNativeSelfVerifierError(`negativeVectors[${i}] must be an object.`);
    }
    const rec = entry as Record<string, unknown>;
    const kind = rec.kind;
    if (kind === "ieee754Hex") {
      negativeHexes.push(String(rec.value));
    } else if (kind === "auxByte") {
      negativeAuxBytes.push(Number(rec.value));
    } else if (kind === "packed59Hex") {
      negativePacked59Hexes.push(String(rec.value));
    } else if (kind === "tupleBytesHex") {
      negativeTupleBytesHexes.push(String(rec.value));
    } else if (kind === "frameBufferHex") {
      negativeFrameBufferHexes.push(String(rec.value));
    } else {
      throw new WlsNativeSelfVerifierError(`Unknown negative vector kind: ${String(kind)}`);
    }
  }

  if (negativeHexes.length === 0) {
    throw new WlsNativeSelfVerifierError("Golden vector document contains no negative ieee754Hex vectors.");
  }

  // 7a. Verify all negative IEEE-754 hex vectors fail closed inside WLS (both is_valid_hex == false AND unpack_hex throws)
  const negBatchProgram = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_NEGATIVE_BATCH_VERIFIER_SOURCE);
  const negRun = runWlsSpectralGap(negBatchProgram, {
    globals: { hexes: negativeHexes },
  });
  if (negRun.vm.error !== null) {
    throw new WlsNativeSelfVerifierError(`Negative hex batch verifier errored: ${negRun.vm.error}`);
  }
  const negRes = negRun.vm.result as Record<string, CoreValue> | null;
  if (!negRes || negRes.passed !== true || negRes.rejectedCount !== negativeHexes.length) {
    throw new WlsNativeSelfVerifierError(
      `Negative hex batch verifier did not reject all invalid wavelengths: ${JSON.stringify(negRes)}`,
    );
  }

  const failClosedProbe = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FAIL_CLOSED_PROBE_SOURCE);
  for (const badHex of negativeHexes) {
    const probeRun = runWlsSpectralGap(failClosedProbe, {
      globals: { hex: badHex },
    });
    if (probeRun.vm.error === null) {
      throw new WlsNativeSelfVerifierError(
        `Fail-closed probe accepted invalid IEEE-754 hex ${badHex} without VM error.`,
      );
    }
  }

  // 7b. Verify all negative auxByte, packed59Hex, tupleBytesHex, and frameBufferHex vectors fail closed inside WLS
  const negTupleBatchProgram = compileWlsSpectralGapStrict(
    WLS_SPECTRAL_GAP_NEGATIVE_TUPLE_BATCH_VERIFIER_SOURCE,
  );
  const negTupleRun = runWlsSpectralGap(negTupleBatchProgram, {
    globals: {
      auxBytes: negativeAuxBytes,
      packed59Hexes: negativePacked59Hexes,
      tupleBytesHexes: negativeTupleBytesHexes,
      frameBufferHexes: negativeFrameBufferHexes,
    },
  });
  if (negTupleRun.vm.error !== null) {
    throw new WlsNativeSelfVerifierError(`Negative tuple/frame batch verifier errored: ${negTupleRun.vm.error}`);
  }
  const negTupleRes = negTupleRun.vm.result as Record<string, CoreValue> | null;
  if (
    !negTupleRes ||
    negTupleRes.passed !== true ||
    negTupleRes.auxRejected !== negativeAuxBytes.length ||
    negTupleRes.packed59Rejected !== negativePacked59Hexes.length ||
    negTupleRes.tupleBytesRejected !== negativeTupleBytesHexes.length ||
    negTupleRes.frameBufferRejected !== negativeFrameBufferHexes.length
  ) {
    throw new WlsNativeSelfVerifierError(
      `Negative tuple/frame batch verifier did not reject all invalid vectors: ${JSON.stringify(negTupleRes)}`,
    );
  }

  const auxProbe = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FAIL_CLOSED_AUX_PROBE_SOURCE);
  for (const badAux of negativeAuxBytes) {
    const probeRun = runWlsSpectralGap(auxProbe, { globals: { auxByte: badAux } });
    if (probeRun.vm.error === null) {
      throw new WlsNativeSelfVerifierError(
        `Fail-closed probe accepted invalid auxByte ${badAux} without VM error.`,
      );
    }
  }

  const tuple59Probe = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FAIL_CLOSED_TUPLE59_PROBE_SOURCE);
  for (const bad59 of negativePacked59Hexes) {
    const probeRun = runWlsSpectralGap(tuple59Probe, { globals: { hex: bad59 } });
    if (probeRun.vm.error === null) {
      throw new WlsNativeSelfVerifierError(
        `Fail-closed probe accepted invalid packed59Hex ${bad59} without VM error.`,
      );
    }
  }

  const tupleBytesProbe = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FAIL_CLOSED_TUPLE_BYTES_PROBE_SOURCE);
  for (const badBytes of negativeTupleBytesHexes) {
    const probeRun = runWlsSpectralGap(tupleBytesProbe, { globals: { hex: badBytes } });
    if (probeRun.vm.error === null) {
      throw new WlsNativeSelfVerifierError(
        `Fail-closed probe accepted invalid tupleBytesHex ${badBytes} without VM error.`,
      );
    }
  }

  const frameProbe = compileWlsSpectralGapStrict(WLS_SPECTRAL_GAP_FAIL_CLOSED_FRAME_PROBE_SOURCE);
  for (const badFrame of negativeFrameBufferHexes) {
    const probeRun = runWlsSpectralGap(frameProbe, { globals: { hex: badFrame } });
    if (probeRun.vm.error === null) {
      throw new WlsNativeSelfVerifierError(
        `Fail-closed probe accepted invalid frameBufferHex without VM error.`,
      );
    }
  }

  // 8. Verify compile-time lane-isolation negative probes fail closed before VM execution
  let compileTimeLaneRejectionCount = 0;
  for (const probe of COMPILE_TIME_NEGATIVE_PROBES) {
    let rejected = false;
    try {
      compileWlsSpectralGapStrict(probe.source);
    } catch (err) {
      if (err instanceof SpectralLaneTypeError && err.code === probe.expectedCode) {
        rejected = true;
      } else {
        throw new WlsNativeSelfVerifierError(
          `Compile-time probe "${probe.label}" threw unexpected error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (!rejected) {
      throw new WlsNativeSelfVerifierError(
        `Compile-time probe "${probe.label}" was not rejected by WLS_SPECTRAL_LANE_CHECK/1.`,
      );
    }
    compileTimeLaneRejectionCount++;
  }

  const negativeRejectionCount =
    negativeHexes.length +
    negativeAuxBytes.length +
    negativePacked59Hexes.length +
    negativeTupleBytesHexes.length +
    negativeFrameBufferHexes.length;

  const totalVectorsVerified =
    binBoundaryCount +
    ulp512TransitionCount +
    tupleWavelengthCount +
    frameWavelengthCount +
    negativeRejectionCount;

  return Object.freeze({
    profile: WLS_SPECTRAL_GAP_SELF_VERIFIER_PROFILE,
    runtimeProfile: WLS_SPECTRAL_GAP_RUNTIME_PROFILE,
    laneCheckProfile: WLS_SPECTRAL_LANE_CHECK_PROFILE,
    passed: true,
    standaloneAudit,
    binBoundaryCount,
    ulp512TransitionCount,
    tupleWavelengthCount,
    frameWavelengthCount,
    auxByteDomainCount,
    negativeHexRejectionCount: negativeHexes.length,
    negativeAuxByteRejectionCount: negativeAuxBytes.length,
    negativePacked59RejectionCount: negativePacked59Hexes.length,
    negativeTupleBytesRejectionCount: negativeTupleBytesHexes.length,
    negativeFrameBufferRejectionCount: negativeFrameBufferHexes.length,
    negativeRejectionCount,
    compileTimeLaneRejectionCount,
    totalVectorsVerified,
  });
}
