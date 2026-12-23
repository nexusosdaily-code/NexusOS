#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
# Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

"""
Zero-Dependency Clean-Room Python Verifier for WLS_SPECTRAL_GAP/1 and
WLS_SPECTRAL_GAP_TUPLES/1.

Independently verifies docs/wls-spectral-gap-bijection-vectors.json using only
the Python 3 standard library and 100% exact integer arithmetic on raw IEEE-754
binary64 bit patterns (zero floating-point division).

Usage:
    python3 scripts/verify_spectral_gap_cleanroom.py [path/to/vectors.json]
"""

from __future__ import annotations

import json
import math
import re
import struct
import sys
from pathlib import Path
from typing import Any

CLEAN_NM_MIN_SCALED = 380 << 43          # 380 * 2^43
CLEAN_NM_MAX_SCALED = 780 << 43          # 780 * 2^43
CLEAN_CE_STEP_SCALED = 25 << 40          # 3.125 * 2^43 = (25/8) * 2^43
CLEAN_CE_BINS = 128
CLEAN_GAP_SUB_STATES = 1 << 44
CLEAN_IMPLICIT_BIT = 1 << 52
CLEAN_MANTISSA_MASK = CLEAN_IMPLICIT_BIT - 1

CLEAN_OAM_MAX = 49
CLEAN_AUX_MAX = 199
CLEAN_TUPLE_BYTES = 9
CLEAN_TUPLE_STRIDE = 4
CLEAN_HEADER_BYTES = 16
CLEAN_MAX_FRAME_TUPLES = 65_536
CLEAN_MAGIC = b"WLSHT001"

HEX16_RE = re.compile(r"^[0-9a-fA-F]{16}$")


class CleanRoomVerifierError(ValueError):
    """Raised whenever a vector or coordinate fails closed."""


def bits64_to_float(bits: int) -> float:
    return struct.unpack(">d", struct.pack(">Q", bits))[0]


def bits64_to_hex(bits: int) -> str:
    return f"{bits:016x}"


def hex_to_bits64(hex_str: str) -> int:
    if not isinstance(hex_str, str) or not HEX16_RE.match(hex_str):
        raise CleanRoomVerifierError("IEEE-754 hex string must be exactly 16 hex characters.")
    return int(hex_str, 16)


def clean_decode_wavelength_bits64(bits: int) -> dict[str, Any]:
    if not isinstance(bits, int) or isinstance(bits, bool) or bits < 0 or bits > 0xFFFF_FFFF_FFFF_FFFF:
        raise CleanRoomVerifierError("IEEE-754 bit pattern must be an unsigned 64-bit integer.")
    if (bits >> 63) != 0:
        raise CleanRoomVerifierError("Negative or -0 wavelength rejected.")
    biased_exp = (bits >> 52) & 0x7FF
    if biased_exp == 0x7FF:
        raise CleanRoomVerifierError("Non-finite (NaN or Infinity) wavelength rejected.")
    significand = CLEAN_IMPLICIT_BIT | (bits & CLEAN_MANTISSA_MASK)

    if biased_exp == 1031:
        # [256, 512): ulp = 2^-44 nm => exact multiple of 2^-43 nm iff even significand
        if (significand & 1) != 0:
            raise CleanRoomVerifierError("Off-grid half-ULP (2^-44 nm) wavelength in [380, 512) nm rejected.")
        scaled_nm = significand >> 1
        exponent = 8
    elif biased_exp == 1032:
        # [512, 1024): ulp = 2^-43 nm => every binary64 is an exact multiple of 2^-43 nm
        scaled_nm = significand
        exponent = 9
    else:
        raise CleanRoomVerifierError(f"Wavelength exponent {biased_exp - 1023} falls outside [380, 780) nm.")

    if scaled_nm < CLEAN_NM_MIN_SCALED or scaled_nm >= CLEAN_NM_MAX_SCALED:
        raise CleanRoomVerifierError("Wavelength falls outside [380, 780) nm.")

    offset = scaled_nm - CLEAN_NM_MIN_SCALED
    bin_idx, gap_value = divmod(offset, CLEAN_CE_STEP_SCALED)

    if bin_idx < 0 or bin_idx >= CLEAN_CE_BINS:
        raise CleanRoomVerifierError("Wavelength falls outside the 128 CE128 bins.")
    if gap_value < 0 or gap_value >= CLEAN_GAP_SUB_STATES:
        raise CleanRoomVerifierError("Wavelength offset inside CE128 bin is >= 2.0 nm (outside exact 44-bit sub-grid).")

    return {
        "bin": bin_idx,
        "gapValue": gap_value,
        "wavelength51": (bin_idx << 44) | gap_value,
        "ieee754Hex": bits64_to_hex(bits),
        "exponent": exponent,
    }


def clean_encode_wavelength51(bin_idx: int, gap_value: int) -> dict[str, Any]:
    if not isinstance(bin_idx, int) or isinstance(bin_idx, bool) or bin_idx < 0 or bin_idx >= CLEAN_CE_BINS:
        raise CleanRoomVerifierError("Bin must be an integer 0-127.")
    if not isinstance(gap_value, int) or isinstance(gap_value, bool) or gap_value < 0 or gap_value >= CLEAN_GAP_SUB_STATES:
        raise CleanRoomVerifierError("gapValue must be an unsigned 44-bit integer.")

    scaled_nm = CLEAN_NM_MIN_SCALED + bin_idx * CLEAN_CE_STEP_SCALED + gap_value
    threshold_512 = 512 << 43

    if scaled_nm < threshold_512:
        mantissa = (scaled_nm << 1) & CLEAN_MANTISSA_MASK
        bits64 = (1031 << 52) | mantissa
    else:
        mantissa = scaled_nm & CLEAN_MANTISSA_MASK
        bits64 = (1032 << 52) | mantissa

    return {
        "lambdaNm": bits64_to_float(bits64),
        "ieee754Hex": bits64_to_hex(bits64),
        "bits64": bits64,
    }


def clean_decode_aux_byte(aux_byte: int) -> dict[str, Any]:
    if not isinstance(aux_byte, int) or isinstance(aux_byte, bool) or aux_byte < 0 or aux_byte > 255:
        raise CleanRoomVerifierError("auxByte must be an integer 0-255.")
    oam = aux_byte >> 2
    if oam > CLEAN_OAM_MAX:
        raise CleanRoomVerifierError(f"Reserved OAM mode {oam} in auxByte {aux_byte}.")
    pol_bit = (aux_byte >> 1) & 1
    dir_bit = aux_byte & 1
    return {
        "oam": oam,
        "pol": "H" if pol_bit == 0 else "V",
        "polBit": pol_bit,
        "dir": "+k" if dir_bit == 0 else "-k",
        "dirBit": dir_bit,
    }


def clean_decode_tuple59(packed59: int) -> dict[str, Any]:
    if not isinstance(packed59, int) or isinstance(packed59, bool) or packed59 < 0 or packed59 >= (1 << 59):
        raise CleanRoomVerifierError("packed59 must be a 59-bit unsigned integer.")
    aux_byte = packed59 & 0xFF
    aux = clean_decode_aux_byte(aux_byte)
    wavelength51 = packed59 >> 8
    bin_idx = wavelength51 >> 44
    gap_value = wavelength51 & ((1 << 44) - 1)
    encoded = clean_encode_wavelength51(bin_idx, gap_value)
    return {
        "lambdaNm": encoded["lambdaNm"],
        "ieee754Hex": encoded["ieee754Hex"],
        "bin": bin_idx,
        "gapValue": gap_value,
        "wavelength51": wavelength51,
        **aux,
        "auxByte": aux_byte,
        "packed59": packed59,
    }


def clean_decode_tuple_bytes(raw: bytes) -> dict[str, Any]:
    if len(raw) != CLEAN_TUPLE_BYTES:
        raise CleanRoomVerifierError(f"Expected exactly {CLEAN_TUPLE_BYTES} bytes.")
    bits64 = struct.unpack_from("<Q", raw, 0)[0]
    wl = clean_decode_wavelength_bits64(bits64)
    aux_byte = raw[8]
    aux = clean_decode_aux_byte(aux_byte)
    packed59 = (wl["wavelength51"] << 8) | aux_byte
    return {
        "lambdaNm": bits64_to_float(bits64),
        "ieee754Hex": wl["ieee754Hex"],
        "bin": wl["bin"],
        "gapValue": wl["gapValue"],
        "wavelength51": wl["wavelength51"],
        **aux,
        "auxByte": aux_byte,
        "packed59": packed59,
    }


def _is_neg_zero(x: float) -> bool:
    return x == 0.0 and math.copysign(1.0, x) < 0.0


def clean_decode_tuple_frame_buffer(raw: bytes) -> list[dict[str, Any]]:
    if len(raw) < CLEAN_HEADER_BYTES:
        raise CleanRoomVerifierError("Invalid or truncated WLSHT001 buffer.")
    if raw[:8] != CLEAN_MAGIC:
        raise CleanRoomVerifierError("Invalid WLSHT001 buffer magic.")
    tuple_count, reserved = struct.unpack_from("<II", raw, 8)
    if reserved != 0:
        raise CleanRoomVerifierError("Non-zero reserved flags in WLSHT001 header.")
    if tuple_count == 0 or tuple_count > CLEAN_MAX_FRAME_TUPLES:
        raise CleanRoomVerifierError(f"Invalid tupleCount {tuple_count}.")
    expected_bytes = CLEAN_HEADER_BYTES + tuple_count * CLEAN_TUPLE_STRIDE * 8
    if len(raw) != expected_bytes:
        raise CleanRoomVerifierError("WLSHT001 buffer length mismatch.")

    tuples: list[dict[str, Any]] = []
    for i in range(tuple_count):
        base = CLEAN_HEADER_BYTES + i * CLEAN_TUPLE_STRIDE * 8
        lambda_bits = struct.unpack_from("<Q", raw, base)[0]
        wl = clean_decode_wavelength_bits64(lambda_bits)
        oam_val, pol_val, dir_val = struct.unpack_from("<ddd", raw, base + 8)

        if not math.isfinite(oam_val) or oam_val != int(oam_val) or _is_neg_zero(oam_val) or oam_val < 0 or oam_val > CLEAN_OAM_MAX:
            raise CleanRoomVerifierError(f"Tuple {i}: invalid OAM coordinate {oam_val}.")
        if pol_val not in (0.0, 1.0) or _is_neg_zero(pol_val):
            raise CleanRoomVerifierError(f"Tuple {i}: invalid polarisation bit {pol_val}.")
        if dir_val not in (0.0, 1.0) or _is_neg_zero(dir_val):
            raise CleanRoomVerifierError(f"Tuple {i}: invalid direction bit {dir_val}.")

        oam_int = int(oam_val)
        pol_int = int(pol_val)
        dir_int = int(dir_val)
        aux_byte = (oam_int << 2) | (pol_int << 1) | dir_int
        if aux_byte > CLEAN_AUX_MAX:
            raise CleanRoomVerifierError(f"Tuple {i}: reserved auxByte {aux_byte}.")
        tuples.append({
            "lambdaNm": bits64_to_float(lambda_bits),
            "ieee754Hex": wl["ieee754Hex"],
            "bin": wl["bin"],
            "gapValue": wl["gapValue"],
            "wavelength51": wl["wavelength51"],
            "oam": oam_int,
            "pol": "H" if pol_int == 0 else "V",
            "polBit": pol_int,
            "dir": "+k" if dir_int == 0 else "-k",
            "dirBit": dir_int,
            "auxByte": aux_byte,
            "packed59": (wl["wavelength51"] << 8) | aux_byte,
        })
    return tuples


def verify_golden_vectors(doc: dict[str, Any]) -> dict[str, Any]:
    if doc.get("format") != "WLS_SPECTRAL_GAP_BIJECTION-KAT/1":
        raise CleanRoomVerifierError(f"Unsupported golden vector format: {doc.get('format')}")

    bin_vectors = doc["binBoundaryVectors"]
    ulp_vectors = doc["ulp512TransitionVectors"]
    tuple_vectors = doc["tupleVectors"]
    frame_vector = doc["frameVector"]
    negative_vectors = doc["negativeVectors"]

    def check_wl(entry: dict[str, Any], label: str) -> None:
        bin_idx = entry["bin"]
        gap_value = int(entry["gapValueDec"])
        expected_hex = entry["ieee754Hex"].lower()
        expected_51 = int(entry["wavelength51Hex"], 16)
        expected_nm = entry["lambdaNm"]

        encoded = clean_encode_wavelength51(bin_idx, gap_value)
        if encoded["ieee754Hex"] != expected_hex:
            raise CleanRoomVerifierError(f"{label}: encoded IEEE-754 hex mismatch ({encoded['ieee754Hex']} != {expected_hex}).")
        if encoded["lambdaNm"] != expected_nm:
            raise CleanRoomVerifierError(f"{label}: encoded lambdaNm mismatch.")

        decoded = clean_decode_wavelength_bits64(hex_to_bits64(expected_hex))
        if decoded["bin"] != bin_idx or decoded["gapValue"] != gap_value or decoded["wavelength51"] != expected_51:
            raise CleanRoomVerifierError(f"{label}: decoded coordinates disagree with vector.")
        if "exponent" in entry and decoded["exponent"] != entry["exponent"]:
            raise CleanRoomVerifierError(f"{label}: exponent mismatch.")

    for i, entry in enumerate(bin_vectors):
        check_wl(entry, f"binBoundaryVectors[{i}]")
    for i, entry in enumerate(ulp_vectors):
        check_wl(entry, f"ulp512TransitionVectors[{i}]")

    for i, entry in enumerate(tuple_vectors):
        from_bytes = clean_decode_tuple_bytes(bytes.fromhex(entry["tupleBytesHex"]))
        packed59 = int(entry["packed59Hex"], 16)
        from_59 = clean_decode_tuple59(packed59)
        if (
            from_bytes["bin"] != entry["bin"]
            or from_bytes["gapValue"] != int(entry["gapValueDec"])
            or from_bytes["oam"] != entry["oam"]
            or from_bytes["pol"] != entry["pol"]
            or from_bytes["dir"] != entry["dir"]
            or from_bytes["auxByte"] != entry["auxByte"]
            or from_bytes["ieee754Hex"] != entry["ieee754Hex"].lower()
            or from_bytes["packed59"] != packed59
        ):
            raise CleanRoomVerifierError(f"tupleVectors[{i}]: 9-byte decode mismatch.")
        if (
            from_59["ieee754Hex"] != from_bytes["ieee754Hex"]
            or from_59["auxByte"] != from_bytes["auxByte"]
            or from_59["packed59"] != from_bytes["packed59"]
        ):
            raise CleanRoomVerifierError(f"tupleVectors[{i}]: 59-bit decode mismatch.")

    decoded_frame = clean_decode_tuple_frame_buffer(bytes.fromhex(frame_vector["bufferHex"]))
    expected_frame_tuples = frame_vector["tuples"]
    if len(decoded_frame) != len(expected_frame_tuples):
        raise CleanRoomVerifierError("frameVector: decoded tuple count mismatch.")
    for i, (got, exp) in enumerate(zip(decoded_frame, expected_frame_tuples)):
        if (
            got["ieee754Hex"] != exp["ieee754Hex"].lower()
            or got["oam"] != exp["oam"]
            or got["pol"] != exp["pol"]
            or got["dir"] != exp["dir"]
            or got["auxByte"] != exp["auxByte"]
        ):
            raise CleanRoomVerifierError(f"frameVector.tuples[{i}]: mismatch.")

    for i, neg in enumerate(negative_vectors):
        kind = neg["kind"]
        rejected = False
        try:
            if kind == "ieee754Hex":
                clean_decode_wavelength_bits64(hex_to_bits64(neg["value"]))
            elif kind == "auxByte":
                clean_decode_aux_byte(neg["value"])
            elif kind == "packed59Hex":
                clean_decode_tuple59(int(neg["value"], 16))
            elif kind == "tupleBytesHex":
                clean_decode_tuple_bytes(bytes.fromhex(neg["value"]))
            elif kind == "frameBufferHex":
                clean_decode_tuple_frame_buffer(bytes.fromhex(neg["value"]))
            else:
                raise RuntimeError(f"Unknown negative vector kind: {kind}")
        except CleanRoomVerifierError:
            rejected = True
        if not rejected:
            raise CleanRoomVerifierError(f"negativeVectors[{i}] ({neg.get('label')}) was unexpectedly accepted.")

    return {
        "verifier": "python-cleanroom/1",
        "passed": True,
        "binBoundaryCount": len(bin_vectors),
        "ulp512TransitionCount": len(ulp_vectors),
        "tupleVectorCount": len(tuple_vectors),
        "frameTupleCount": len(decoded_frame),
        "negativeRejectionCount": len(negative_vectors),
    }


def main(argv: list[str]) -> int:
    default_path = Path(__file__).resolve().parent.parent / "docs" / "wls-spectral-gap-bijection-vectors.json"
    vector_path = Path(argv[1]) if len(argv) > 1 else default_path
    with vector_path.open("r", encoding="utf-8") as fh:
        doc = json.load(fh)
    report = verify_golden_vectors(doc)
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
