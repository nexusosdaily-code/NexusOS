/** Disposable-browser targets only. Never report URLs, titles, IDs or heap contents. */
import assert from "node:assert/strict";
import type { CDPSession } from "playwright-core";
import { memoryTrend } from "./development-soak-policy";

export type TargetKind = "worker" | "frame";
export type TargetPoint = { elapsedMs: number; heapUsed: number | null };
export type TargetInfo = {
  targetId: string; type: string; browserContextId?: string; url?: string;
};
const unsupported = (error: unknown) =>
  /wasn't found|not supported|unsupported target command/i.test(String(error));
export function ownedTargets(infos: TargetInfo[], contextId: string) {
  assert(contextId, "exclusive browser context required");
  const targets = infos.filter(t => t.browserContextId === contextId &&
    ["worker", "shared_worker", "service_worker", "iframe"].includes(t.type));
  assert(targets.length <= 32, "owned target budget");
  return targets;
}

export function targetTrend(points: TargetPoint[]) {
  const supported = points.length >= 8 && points.every(p => p.heapUsed !== null);
  assert(points.every(p => Number.isFinite(p.elapsedMs) &&
    (p.heapUsed === null || Number.isFinite(p.heapUsed) && p.heapUsed > 0)), "invalid target heap");
  if (!supported) return { verdict: "UNVERIFIED", heap: null };
  const trend = memoryTrend(points.map(p => ({ ...p, heapUsed: p.heapUsed!, rss: 0, modules: 0 })));
  return { verdict: trend.plateau ? "BOUNDED_WINDOW" : "GROWTH", heap: trend.heap };
}

/** Non-flattened CDP transport gives workers and OOPIFs their own command stream.
 * Every command (including attach/discovery) has a strict deadline. */
export class TargetHeaps {
  private nextId = 0;
  private pending = new Map<number, {
    session: string; resolve: (v: any) => void; reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();
  private targets = new Map<string, {
    session: string; kind: TargetKind; slot: number; supported: boolean;
    source: "synthetic-control" | "editor-owned";
    points: TargetPoint[];
  }>();
  private onMessage = (event: { sessionId: string; message: string }) => {
    const value = JSON.parse(event.message);
    const pending = this.pending.get(value.id);
    if (!pending || pending.session !== event.sessionId) return;
    clearTimeout(pending.timer); this.pending.delete(value.id);
    if (value.error) pending.reject(new Error(
      value.error.code === -32601 ? "unsupported target command" : "target command failed"));
    else pending.resolve(value.result);
  };
  constructor(private cdp: CDPSession, private contextId: string,
    private fixtures: Partial<Record<TargetKind, string>> = {}) {
    cdp.on("Target.receivedMessageFromTarget", this.onMessage);
  }
  async bounded(method: string, params: any = {}) {
    let timer: ReturnType<typeof setTimeout>;
    try {
      return await Promise.race([
        this.cdp.send(method as any, params),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("target protocol deadline")), 10_000);
        }),
      ]);
    } finally { clearTimeout(timer!); }
  }
  private send(session: string, method: string, params = {}): Promise<any> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id); reject(new Error("target command deadline"));
      }, 10_000);
      this.pending.set(id, { session, resolve, reject, timer });
      void this.bounded("Target.sendMessageToTarget", {
        sessionId: session, message: JSON.stringify({ id, method, params }),
      }).catch(() => {
        clearTimeout(timer); this.pending.delete(id); reject(new Error("target transport failed"));
      });
    });
  }
  async discover() {
    let targetInfos: TargetInfo[];
    try { ({ targetInfos } = await this.bounded("Target.getTargets")); }
    catch (error) {
      // Unsupported discovery is not the same as an empty, proved heap.
      if (!this.targets.size && unsupported(error)) return;
      throw error;
    }
    const current = ownedTargets(targetInfos, this.contextId);
    // Do not silently reset baselines when a worker/frame disappears or changes.
    for (const id of this.targets.keys())
      assert(current.some(t => t.targetId === id), "measured target disappeared");
    for (const info of current) {
      if (this.targets.has(info.targetId)) continue;
      const kind: TargetKind = info.type === "iframe" ? "frame" : "worker";
      let sessionId = "";
      try {
        ({ sessionId } = await this.bounded("Target.attachToTarget", {
          targetId: info.targetId, flatten: false,
        }));
      } catch (error) { if (!unsupported(error)) throw error; }
      const target = { session: sessionId, kind,
        source: (info.url === this.fixtures[kind] && info.url !== undefined ?
          "synthetic-control" : "editor-owned") as "synthetic-control" | "editor-owned",
        slot: this.targets.size + 1, supported: !!sessionId, points: [] as TargetPoint[] };
      this.targets.set(info.targetId, target);
      if (!sessionId) continue;
      try { await this.measure(target.session); }
      catch (error) {
        if ((error as Error).message !== "unsupported target command") throw error;
        target.supported = false;
      }
    }
  }
  private async measure(session: string) {
    await this.send(session, "HeapProfiler.collectGarbage");
    const { usedSize } = await this.send(session, "Runtime.getHeapUsage");
    assert(Number.isFinite(usedSize) && usedSize > 0, "invalid target heap");
    return usedSize as number;
  }
  async sample(elapsedMs: number) {
    await this.discover();
    for (const target of this.targets.values())
      target.points.push({ elapsedMs, heapUsed: target.supported ? await this.measure(target.session) : null });
  }
  async allocate(kind: TargetKind) {
    const targets = [...this.targets.values()].filter(t =>
      t.kind === kind && t.source === "synthetic-control" && t.supported);
    // A missing category is unverified, never a successful sensitivity control.
    if (!targets.length) return false;
    // Exactly one synthetic allocation per tick, capped at 20 MiB per window.
    const result = await this.send(targets[0].session, "Runtime.evaluate", {
      expression: "((globalThis.__rendererLeak ??= []).push(new Array(128 * 1024).fill(42)), true)",
      returnByValue: true,
    });
    assert(!result.exceptionDetails && result.result?.value === true, "target allocation failed");
    return true;
  }
  evidence() {
    return (["worker", "frame"] as const).map(kind => {
      const targets = [...this.targets.values()].filter(t => t.kind === kind);
      const series = targets.map(t => ({
        slot: t.slot, source: t.source, samples: t.points, ...targetTrend(t.points),
      }));
      return { kind,
        syntheticControl: series.find(t => t.source === "synthetic-control")?.verdict ?? "UNVERIFIED",
        verdict: series.some(t => t.verdict === "GROWTH") ? "GROWTH" :
        !series.length || series.some(t => t.verdict === "UNVERIFIED") ? "UNVERIFIED" :
          "BOUNDED_WINDOW", targets: series };
    });
  }
  async close() {
    this.cdp.off("Target.receivedMessageFromTarget", this.onMessage);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer); pending.reject(new Error("target sampler closed"));
    }
    this.pending.clear();
    for (const target of this.targets.values())
      if (target.session) await this.bounded("Target.detachFromTarget", { sessionId: target.session });
  }
}
