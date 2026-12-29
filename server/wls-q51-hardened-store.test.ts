import { describe, expect, it } from "vitest";
import { openQ51Hardened, sealQ51Hardened } from "@shared/wls-q51-hardened-store";

const MAX = (1n << 35n) - 1n;
const words = [
  [0, 0n],
  [1, MAX],
  [2, 0x2aaaaaaaan],
  [3, 0x555555555n],
  [4, 0x123456789n],
  [5, 0x7edcba987n],
] as const;

function open(stored: bigint) {
  try {
    return openQ51Hardened(stored);
  } catch {
    return null;
  }
}

describe("WLS_Q51_HARDENED_STORE/1", () => {
  it("keeps a frozen layout and returns an undamaged word unchanged", () => {
    expect(sealQ51Hardened(0, 0n)).toBe(0n);
    for (const [lane, payload] of words) {
      const stored = sealQ51Hardened(lane, payload);
      expect((stored >> 51n) & 15n).toBe(BigInt(lane));
      expect((stored >> 55n) & 15n).toBe(BigInt(lane));
      expect(openQ51Hardened(stored)).toEqual({ laneId: lane, payload, correctedBits: 0 });
    }
  });

  it("repairs or refuses every single damaged bit and never returns a wrong answer", () => {
    for (const [lane, payload] of words) {
      const stored = sealQ51Hardened(lane, payload);
      let repaired = 0;
      for (let a = 0n; a < 64n; a++) {
        const result = open(stored ^ (1n << a));
        if (!result) continue;
        expect(result).toEqual({ laneId: lane, payload, correctedBits: 1 });
        repaired++;
      }
      expect(repaired).toBe(47);
    }
  });

  it("repairs or refuses every pair of damaged bits and never returns a wrong answer", () => {
    for (const [lane, payload] of words) {
      const stored = sealQ51Hardened(lane, payload);
      let repaired = 0;
      let wrong = 0;
      for (let a = 0n; a < 64n; a++) {
        for (let b = a + 1n; b < 64n; b++) {
          const result = open(stored ^ (1n << a) ^ (1n << b));
          if (!result) continue;
          if (result.laneId === lane && result.payload === payload) repaired++;
          else wrong++;
        }
      }
      expect(wrong).toBe(0);
      expect(repaired).toBe((47 * 46) / 2);
    }
  });

  it("refuses values that are not a stored word", () => {
    for (const bad of [-1n, 1n << 64n, 5 as unknown as bigint]) {
      expect(() => openQ51Hardened(bad)).toThrow(/unsigned 64-bit/);
    }
    expect(() => sealQ51Hardened(6 as never, 1n)).toThrow();
    expect(() => sealQ51Hardened(1, MAX + 1n)).toThrow();
  });
});
