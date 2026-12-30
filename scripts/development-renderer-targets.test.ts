import { EventEmitter } from "node:events";
import { expect, it, vi, type Mock } from "vitest";
import type { CDPSession } from "playwright-core";
import { ownedTargets, targetTrend, TargetHeaps } from "./development-renderer-targets";
import { MiB } from "./development-soak-policy";

const points = (growth = 0) => Array.from({ length: 20 }, (_, i) => ({
  elapsedMs: i * 1000, heapUsed: (10 + i * growth) * MiB,
}));
it("keeps target heaps independent from main heap, RSS and server evidence", () => {
  expect(targetTrend(points()).verdict).toBe("BOUNDED_WINDOW");
  expect(targetTrend(points(1)).verdict).toBe("GROWTH");
  expect(targetTrend(points().map(p => ({ ...p, heapUsed: null })))).toEqual({
    verdict: "UNVERIFIED", heap: null,
  });
  expect(targetTrend([]).verdict).toBe("UNVERIFIED");
  expect(targetTrend(points().map((p, i) => ({ ...p, heapUsed: i === 1 ? null : p.heapUsed }))).verdict)
    .toBe("UNVERIFIED");
  for (const heapUsed of [0, -1, NaN, Infinity])
    expect(() => targetTrend(points().map(p => ({ ...p, heapUsed })))).toThrow();
});
it("discovers only worker and OOPIF targets in the exclusive owned context", () => {
  expect(ownedTargets([
    { targetId: "a", type: "worker", browserContextId: "owned" },
    { targetId: "b", type: "iframe", browserContextId: "owned" },
    { targetId: "c", type: "worker", browserContextId: "foreign" },
    { targetId: "d", type: "page", browserContextId: "owned" },
    { targetId: "e", type: "worker" },
  ], "owned").map(t => t.targetId)).toEqual(["a", "b"]);
  expect(() => ownedTargets([], "")).toThrow();
  expect(() => ownedTargets(Array.from({ length: 33 }, (_, i) => ({
    targetId: String(i), type: "worker", browserContextId: "owned",
  })), "owned")).toThrow("budget");
});

function fixture(extra = false) {
  const cdp = new EventEmitter() as EventEmitter & { send: Mock<(method: string, params?: any) => Promise<any>> };
  let present = true, unsupported = false, bad = false, stall = false;
  let heap = MiB;
  const commands: string[] = [];
  cdp.send = vi.fn(async (method: string, params: any = {}) => {
    if (method === "Target.getTargets") return { targetInfos: present ? [
      ...(extra ? [{ targetId: "other", type: "iframe", browserContextId: "owned" }] : []),
      { targetId: "private-id", type: "worker", browserContextId: "owned", url: "private-url" },
    ] : [] };
    if (method === "Target.attachToTarget") return { sessionId: params.targetId === "other" ? "other" : "session" };
    if (method === "Target.sendMessageToTarget") {
      const message = JSON.parse(params.message);
      commands.push(message.method);
      if (!stall) queueMicrotask(() => cdp.emit("Target.receivedMessageFromTarget", {
        sessionId: params.sessionId, message: JSON.stringify({ id: message.id,
          ...(unsupported ? { error: { code: -32601 } } :
            { result: { usedSize: bad ? 0 : params.sessionId === "other" ? MiB : heap, result: { value: true } } }),
        }),
      }));
    }
    return {};
  });
  return { sampler: new TargetHeaps(cdp as unknown as CDPSession, "owned", { worker: "private-url" }), cdp, commands,
    remove: () => { present = false; }, unsupported: () => { unsupported = true; },
    bad: () => { bad = true; }, stall: () => { stall = true; }, grow: () => { heap += MiB; } };
}
it("samples post-GC heaps without leaking protocol metadata into numeric evidence", async () => {
  const f = fixture();
  await f.sampler.discover();
  for (let i = 0; i < 8; i++) await f.sampler.sample(i * 1000);
  expect(f.commands).toEqual(Array.from({ length: 9 }, () =>
    ["HeapProfiler.collectGarbage", "Runtime.getHeapUsage"]).flat());
  expect(f.sampler.evidence()).toMatchObject([
    { kind: "worker", verdict: "BOUNDED_WINDOW", targets: [{ slot: 1 }] },
    { kind: "frame", verdict: "UNVERIFIED", targets: [] },
  ]);
  expect(JSON.stringify(f.sampler.evidence())).not.toMatch(/private|session|url/);
  expect(await f.sampler.allocate("worker")).toBe(true);
  expect(await f.sampler.allocate("frame")).toBe(false);
  await f.sampler.close();
  expect(f.cdp.listenerCount("Target.receivedMessageFromTarget")).toBe(0);
  expect(f.cdp.send).toHaveBeenCalledWith("Target.detachFromTarget", { sessionId: "session" });
});
it("never converts unsupported or disappearing targets into a passing plateau", async () => {
  const f = fixture();
  f.unsupported();
  await f.sampler.discover();
  await f.sampler.sample(1000);
  expect(f.sampler.evidence()[0]).toMatchObject({
    verdict: "UNVERIFIED", targets: [{ samples: [{ heapUsed: null }] }],
  });
  f.remove();
  await expect(f.sampler.discover()).rejects.toThrow("disappeared");
  await f.sampler.close();
});
it("fails invalid native measurements and bounds unresponsive target commands", async () => {
  const invalid = fixture(); invalid.bad();
  await expect(invalid.sampler.discover()).rejects.toThrow("invalid target heap");
  await invalid.sampler.close();
  vi.useFakeTimers();
  try {
    const f = fixture(); f.stall();
    const rejected = expect(f.sampler.discover()).rejects.toThrow("deadline");
    await vi.advanceTimersByTimeAsync(10_001);
    await rejected;
    await f.sampler.close();
  } finally { vi.useRealTimers(); }
});
it("reports independent worker/frame trends and does not allocate into an editor-owned frame", async () => {
  const f = fixture(true);
  await f.sampler.discover();
  for (let i = 0; i < 20; i++) {
    f.grow(); await f.sampler.sample(i * 1000);
  }
  expect(f.sampler.evidence()).toMatchObject([
    { kind: "worker", verdict: "GROWTH", syntheticControl: "GROWTH" },
    { kind: "frame", verdict: "BOUNDED_WINDOW", syntheticControl: "UNVERIFIED",
      targets: [{ source: "editor-owned" }] },
  ]);
  expect(await f.sampler.allocate("frame")).toBe(false);
  await f.sampler.close();
});
it("marks unavailable discovery/attachment unverified but does not suppress target loss errors", async () => {
  for (const method of ["Target.getTargets", "Target.attachToTarget"]) {
    const f = fixture();
    const original = f.cdp.send.getMockImplementation()!;
    f.cdp.send.mockImplementation(async (command, params) => {
      if (command === method) throw new Error("method wasn't found");
      return original(command, params);
    });
    await f.sampler.discover();
    await f.sampler.sample(1000);
    expect(f.sampler.evidence().every(t => t.verdict === "UNVERIFIED")).toBe(true);
    await f.sampler.close();
  }
  const f = fixture();
  const original = f.cdp.send.getMockImplementation()!;
  f.cdp.send.mockImplementation(async (command, params) => {
    if (command === "Target.attachToTarget") throw new Error("Target not found");
    return original(command, params);
  });
  await expect(f.sampler.discover()).rejects.toThrow("Target not found");
  await f.sampler.close();
});
