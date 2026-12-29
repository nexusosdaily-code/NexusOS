import { describe, expect, it } from "vitest";
import { decodeP2PFecStripe, encodeP2PFecStripes } from "@shared/p2p-adaptive-telemetry";
import { P2P_FEC_HEADER_BYTES } from "@shared/p2p-adaptive-telemetry-core";
import { LANE_TAG_LANES, applyLanePattern, laneTag, passesLane } from "@shared/wls-lane-hardening";
import { packHubWavelengthFromParts } from "@shared/wls-spectral-gap-v2";

const bytes = (length: number, seed: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed * 17) & 255);
const stripe = (payload: Uint8Array, hardened = true, paritySymbols = 4) =>
  encodeP2PFecStripes({ kind: 0, chunkIndex: 7, payload, paritySymbols, hardened })[0];
const symbols = (frame: ArrayBuffer) => (frame.byteLength - P2P_FEC_HEADER_BYTES) / 8;
const put = (frame: ArrayBuffer, index: number, value: number) => {
  const copy = frame.slice(0);
  new DataView(copy).setFloat64(P2P_FEC_HEADER_BYTES + index * 8, value, true);
  return copy;
};
/** A whole stripe of another lane's symbols carried under a file-sharing header. */
const foreign = (from: ArrayBuffer, lane: 1 | 3 | 4 | 5, label: 1 | 2 | 3 | 4 | 5) => {
  let out = from.slice(0);
  const own = Float64Array.from({ length: symbols(from) }, (_, i) => packHubWavelengthFromParts(lane, i * 977 + 5, i & 511));
  applyLanePattern(lane, own);
  own.forEach((nm, i) => {
    const relabelled = label === lane ? nm : packHubWavelengthFromParts(label, i * 977 + 5, i & 511);
    out = put(out, i, relabelled);
  });
  return out;
};

describe("lane-hardened file stripes", () => {
  const payload = bytes(1000, 1);

  it("round-trips and leaves the received buffer unchanged", () => {
    const frame = stripe(payload);
    const before = new Uint8Array(frame.slice(0));
    expect(decodeP2PFecStripe(frame, { hardened: true }).bytes).toEqual(payload);
    expect(new Uint8Array(frame)).toEqual(before);
  });

  it("repairs a damaged, missing or stray symbol", () => {
    const frame = stripe(payload);
    const other = new DataView(stripe(bytes(1000, 2))).getFloat64(P2P_FEC_HEADER_BYTES, true);
    for (const value of [NaN, 123.456, packHubWavelengthFromParts(3, 1, 1), other]) {
      expect(decodeP2PFecStripe(put(frame, 0, value), { hardened: true }).bytes).toEqual(payload);
    }
  });

  it("refuses another lane's symbols, as they are or relabelled", () => {
    const frame = stripe(payload);
    for (const lane of [1, 3, 4, 5] as const) {
      expect(() => decodeP2PFecStripe(foreign(frame, lane, lane), { hardened: true })).toThrow();
      expect(() => decodeP2PFecStripe(foreign(frame, lane, 2), { hardened: true })).toThrow();
    }
  });

  it("refuses a stripe whose chunk number was changed", () => {
    const moved = stripe(payload).slice(0);
    new DataView(moved).setUint32(8, 8, true);
    expect(() => decodeP2PFecStripe(moved, { hardened: true })).toThrow(/lane check/);
  });

  it("keeps the older format for older devices and never mixes the two", () => {
    const plain = stripe(payload, false);
    expect(decodeP2PFecStripe(plain).bytes).toEqual(payload);
    expect(() => decodeP2PFecStripe(plain, { hardened: true })).toThrow(/version/);
    expect(() => decodeP2PFecStripe(stripe(payload))).toThrow(/version/);
  });

  it("handles the largest stripe and parity together", () => {
    const large = bytes(4096, 3);
    expect(decodeP2PFecStripe(stripe(large, true, 16), { hardened: true }).bytes).toEqual(large);
  });
});

describe("short lane check for call and livestream setup messages", () => {
  const offer = JSON.stringify({ type: "offer", sdp: "v=0" });
  const tag = laneTag(LANE_TAG_LANES.CALL, "offer", offer);

  it("accepts the matching message after a relay round trip, and an older sender with no check", () => {
    expect(passesLane(LANE_TAG_LANES.CALL, "offer", JSON.stringify(JSON.parse(offer)), tag)).toBe(true);
    expect(passesLane(LANE_TAG_LANES.CALL, "offer", offer, undefined)).toBe(true);
  });

  it("refuses another lane, another kind or altered content", () => {
    expect(passesLane(LANE_TAG_LANES.LIVESTREAM, "offer", offer, tag)).toBe(false);
    expect(passesLane(LANE_TAG_LANES.CALL, "answer", offer, tag)).toBe(false);
    expect(passesLane(LANE_TAG_LANES.CALL, "offer", offer + " ", tag)).toBe(false);
  });
});
