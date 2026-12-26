import { describe, expect, it } from "vitest";
import { nativeP2PDeadlineMs } from "./p2p-integrity-budget";

describe("native maximum-size integrity audit budget", () => {
  it.each([0, 1, 65537, 8388608, 8388609, 120 * 1024 * 1024])(
    "retains the original three-minute deadline for %s bytes",
    size => expect(nativeP2PDeadlineMs(size)).toBe(180_000),
  );
  it("allows the independently measured native maximum transfer without an unbounded wait", () => {
    expect(nativeP2PDeadlineMs(256 * 1024 * 1024)).toBe(316_000);
    expect(nativeP2PDeadlineMs(256 * 1024 * 1024)).toBeGreaterThan(190_944);
  });
  it.each([-1, 0.5, NaN, Infinity, 256 * 1024 * 1024 + 1])(
    "rejects invalid or oversized declarations %s",
    size => expect(() => nativeP2PDeadlineMs(size)).toThrow("Invalid native P2P audit size"),
  );
});
