import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const queries: { text: string; values?: unknown[] }[] = [];
vi.mock("./db", () => ({
  db: {},
  pool: { query: vi.fn(async (text: string, values?: unknown[]) => { queries.push({ text, values }); return { rows: [], rowCount: 0 }; }) },
}));
vi.mock("./financial-background-policy", () => ({ automaticFinancialJobsAllowed: () => false }));

const kernel = await import("./kernel_agents");
const { KERNEL_AGENT_DEFINITIONS, kernelJobFor, kernelJobHandler, kernelPsiChannel, getAllAgentStates } = kernel;
const { CoordinatorRefusal, assertReferenceOnly } = await import("./coordinator-jobs");

beforeAll(() => { vi.useFakeTimers(); kernel.startKernelAgents(); });
afterAll(() => vi.useRealTimers());

const def = (id: string) => KERNEL_AGENT_DEFINITIONS.find(d => d.agentId === id)!;

describe("existing agents on the job system", () => {
  it("keeps the four agents, their Ψ channels and their timing", () => {
    expect(KERNEL_AGENT_DEFINITIONS.map(d => [d.agentId, kernelPsiChannel(d), d.intervalMs, d.financial])).toEqual([
      ["os_kernel", "Ψ(8,0,H)", 180_000, false],
      ["scheduler_daemon", "Ψ(80,5,H)", 60_000, true],
      ["watchdog_daemon", "Ψ(95,10,V)", 120_000, true],
      ["auth_gateway", "Ψ(110,15,H)", 300_000, false],
    ]);
    // The pre-existing inscription channels stay the agents' own work addresses.
    const src = readFileSync(join(__dirname, "kernel_agents.ts"), "utf8");
    expect(src).toContain('psiChannel: "Ψ(95,10,V)"');
    expect(src).toContain('psiChannel: "Ψ(110,15,H)"');
  });

  it("queues one job per cadence slot with a slot deadline and no retries", () => {
    const d = def("os_kernel");
    const a = kernelJobFor(d, 1_800_000_000_000 + 5);
    const b = kernelJobFor(d, 1_800_000_000_000 + 170_000);
    expect(a.jobKey).toBe(b.jobKey);
    expect(a.maxAttempts).toBe(1);
    expect(a.deadlineAt.getTime() - (a.refs.slot as number)).toBe(d.intervalMs);
    expect(() => assertReferenceOnly(a.refs)).not.toThrow();
    expect(kernelJobFor(d, 1_800_000_000_000 + 200_000).jobKey).not.toBe(a.jobKey);
  });

  it("registers every agent but only starts producers for the non-financial ones while the hold is in force", async () => {
    await vi.advanceTimersByTimeAsync(31_000);
    const registered = queries.filter(q => q.text.includes("INSERT INTO coordinator_agents")).map(q => q.values?.[0]);
    expect(registered).toEqual(["os_kernel", "scheduler_daemon", "watchdog_daemon", "auth_gateway"]);
    const queued = queries.filter(q => q.text.includes("INSERT INTO coordinator_jobs")).map(q => String(q.values?.[1]));
    expect(queued.some(k => k.startsWith("kernel:os_kernel:"))).toBe(true);
    expect(queued.some(k => k.startsWith("kernel:auth_gateway:"))).toBe(true);
    expect(queued.some(k => k.includes("scheduler_daemon") || k.includes("watchdog_daemon"))).toBe(false);
    for (const q of queries.filter(q => q.text.includes("INSERT INTO coordinator_jobs"))) {
      expect(JSON.stringify(q.values)).not.toMatch(/wnsp:\/\/|@|username/);
    }
  });

  it("refuses financial work while held, without touching the tick", async () => {
    const tick = vi.fn(async () => {});
    const handler = kernelJobHandler({ ...def("scheduler_daemon"), tick }, () => false);
    await expect(handler({} as any)).rejects.toBeInstanceOf(CoordinatorRefusal);
    expect(tick).not.toHaveBeenCalled();
  });

  it("runs the same tick and keeps the same status bookkeeping", async () => {
    const before = getAllAgentStates().find(s => s.agentId === "os_kernel")!.cycleCount;
    const tick = vi.fn(async () => {});
    const result = await kernelJobHandler({ ...def("os_kernel"), tick })({} as any);
    expect(tick).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ kind: "finished", outcome: { cycle: before + 1, actionsCompleted: 0 } });
    const state = getAllAgentStates().find(s => s.agentId === "os_kernel")!;
    expect(state).toMatchObject({ status: "ACTIVE", cycleCount: before + 1 });

    const failing = kernelJobHandler({ ...def("auth_gateway"), tick: async () => { throw new Error("boom"); } });
    await expect(failing({} as any)).rejects.toThrow("boom");
    expect(getAllAgentStates().find(s => s.agentId === "auth_gateway")).toMatchObject({ status: "ERROR", errorCount: 1 });
  });
});
