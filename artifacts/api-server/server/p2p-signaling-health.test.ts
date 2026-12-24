import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createP2PSignalingHealth, type P2PSignalingOutcome } from "./p2p-signaling-health";

let health: ReturnType<typeof createP2PSignalingHealth>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance", "setInterval", "clearInterval"] });
  health = createP2PSignalingHealth();
});
afterEach(() => {
  health.close();
  vi.useRealTimers();
});

it("expires old counts on schedule even while new drops keep arriving", () => {
  health.record("not_ready");
  vi.advanceTimersByTime(300_000);
  health.record("transport_disconnected");
  vi.advanceTimersByTime(299_999);
  expect(health.snapshot().counts).toMatchObject({ not_ready: 1, transport_disconnected: 1 });
  vi.advanceTimersByTime(1);
  expect(health.snapshot().counts).toMatchObject({ not_ready: 0, transport_disconnected: 1 });
  vi.advanceTimersByTime(300_000);
  expect(Object.values(health.snapshot().counts)).toEqual(Array(8).fill(0));
});

it("cannot add a caller-supplied field or keep counts after shutdown", () => {
  for (const marker of ["private-name.txt", "constructor", "__proto__"]) {
    health.record(marker as P2PSignalingOutcome);
    expect(Object.hasOwn(health.snapshot().counts, marker)).toBe(false);
  }
  expect(Object.values(health.snapshot().counts)).toEqual(Array(8).fill(0));
  health.record("ready_sent");
  const snapshot = health.snapshot();
  snapshot.counts.ready_sent = 900;
  expect(health.snapshot().counts.ready_sent).toBe(1);
  health.close();
  health.record("ready_sent");
  expect(health.snapshot().counts.ready_sent).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
