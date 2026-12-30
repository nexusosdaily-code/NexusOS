import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LAB_INPUT, runLab, runLabSource } from "./learning-lab-core";
import { createLabJob, createSourceJob } from "./learning-lab";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Learning Lab retained WLS integration", () => {
  it("trains a real model and independently checks held-out predictions", () => {
    const result = runLab(DEFAULT_LAB_INPUT);
    expect(result.finalMistakes).toBe(0);
    expect(result.initialMistakes).toBeGreaterThan(result.finalMistakes);
    expect(result.predictions).toEqual([1, 0]);
    expect(result.evaluationMistakes).toBe(0);
    expect(result.scaler).toBeNull();
    expect(result.parameterUpdates).toHaveLength(12);
    expect(result.sources.map(s => s.label)).toEqual(["Train classifier", "Evaluate classifier"]);
    for (const stage of result.sources) {
      expect(stage.cycles).toBeGreaterThan(0);
      expect(stage.cycles).toBeLessThanOrEqual(2048);
    }
    const { w1, w2, bias } = result.model;
    const samples = JSON.parse(DEFAULT_LAB_INPUT.evaluationText);
    expect(samples.map((p: { x1: string; x2: string }) =>
      Number(w1) * Number(p.x1) + Number(w2) * Number(p.x2) + Number(bias) >= 0 ? 1 : 0,
    )).toEqual(result.predictions);
  });

  it("fits only training data and preserves the same model when evaluation changes", () => {
    const first = runLab({ ...DEFAULT_LAB_INPUT, scaled: true });
    const next = runLab({ ...DEFAULT_LAB_INPUT, scaled: true, evaluationText:
      '[{"x1":"0.250","x2":"0.250","label":1}]' });
    expect(first.scaler).toEqual({ maxAbsX1: "0.500", maxAbsX2: "0.500" });
    expect(next.scaler).toEqual(first.scaler);
    expect(next.model).toEqual(first.model);
    expect(first.sources).toHaveLength(4);
    expect(() => runLab({ ...DEFAULT_LAB_INPUT, scaled: true,
      evaluationText: '[{"x1":"0.501","x2":"0.500","label":1}]' })).toThrow();
  });

  it.each([
    { trainingText: "not json" },
    { trainingText: "[]" },
    { epochs: 4 },
    { learningRate: "0.000" },
    { learningRate: "1.001" },
    { evaluationText: '[{"x1":"9.000","x2":"0","label":1}]' },
    { trainingText: '[{"x1":"0","x2":"0","label":true}]' },
    { trainingText: " ".repeat(12_001) },
    { evaluationText: JSON.stringify(Array(17).fill({ x1: "0", x2: "0", label: 0 })) },
  ])("rejects unsupported input without success %#", (change) => {
    expect(() => runLab({ ...DEFAULT_LAB_INPUT, ...change })).toThrow();
  });

  it("reports nonseparable errors instead of promising universal learning", () => {
    const result = runLab({ ...DEFAULT_LAB_INPUT, trainingText: JSON.stringify([
      { x1: "-1", x2: "-1", label: 0 }, { x1: "-1", x2: "1", label: 1 },
      { x1: "1", x2: "-1", label: 1 }, { x1: "1", x2: "1", label: 0 },
    ]) });
    expect(result.finalMistakes).toBeGreaterThan(0);
  });

  it("runs generated source through the retained VM and rejects host capabilities", () => {
    const result = runLab(DEFAULT_LAB_INPUT);
    expect(runLabSource(result.sources[0].source).cycles).toBe(result.sources[0].cycles);
    expect(() => runLabSource("fetch('https://example.com')")).toThrow();
    expect(() => runLabSource("")).toThrow();
    expect(() => runLabSource("x".repeat(65_537))).toThrow();
  });
});

class StandInWorker {
  static latest: StandInWorker;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() { StandInWorker.latest = this; }
}

describe("Learning Lab worker ownership", () => {
  it("terminates a successful worker and passes only explicit inputs", async () => {
    vi.stubGlobal("Worker", StandInWorker);
    const task = createLabJob(DEFAULT_LAB_INPUT);
    const worker = StandInWorker.latest;
    expect(worker.postMessage).toHaveBeenCalledWith({ kind: "lab", input: DEFAULT_LAB_INPUT });
    const result = runLab(DEFAULT_LAB_INPUT);
    worker.onmessage!({ data: { ok: true, result } } as MessageEvent);
    await expect(task.promise).resolves.toEqual(result);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("cancels and rejects stale callbacks without retaining a worker", async () => {
    vi.stubGlobal("Worker", StandInWorker);
    const task = createSourceJob("test");
    const worker = StandInWorker.latest;
    const stale = worker.onmessage!;
    task.cancel();
    stale({ data: { ok: true, result: {} } } as MessageEvent);
    await expect(task.promise).rejects.toThrow("cancelled");
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
  it("enforces the deadline when a worker never responds", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", StandInWorker);
    const task = createLabJob(DEFAULT_LAB_INPUT);
    const rejected = expect(task.promise).rejects.toThrow("deadline");
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(StandInWorker.latest.terminate).toHaveBeenCalledTimes(1);
  });
  it.each(["success", "failure", "onerror", "onmessageerror"] as const)(
    "ignores a late %s after timeout and a distinct fresh training result",
    async (reply) => {
      vi.useFakeTimers();
      vi.stubGlobal("Worker", StandInWorker);
      const old = createLabJob(DEFAULT_LAB_INPUT);
      const oldWorker = StandInWorker.latest;
      // Save callbacks before deadline cleanup detaches them from the worker.
      const staleMessage = oldWorker.onmessage!;
      const staleError = oldWorker.onerror!;
      const staleMessageError = oldWorker.onmessageerror!;
      const rejected = expect(old.promise).rejects.toThrow("10-second deadline");
      await vi.advanceTimersByTimeAsync(9_999);
      expect(oldWorker.terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await rejected;
      const timeoutError = await old.promise.catch(error => error);
      expect(oldWorker.onmessage).toBeNull();
      expect(oldWorker.onerror).toBeNull();
      expect(oldWorker.onmessageerror).toBeNull();
      expect(oldWorker.terminate).toHaveBeenCalledTimes(1);

      const freshInput = { ...DEFAULT_LAB_INPUT,
        evaluationText: '[{"x1":"-0.250","x2":"-0.250","label":0}]' };
      const freshResult = runLab(freshInput);
      const oldResult = runLab(DEFAULT_LAB_INPUT);
      expect(freshResult.predictions).not.toEqual(oldResult.predictions);
      const fresh = createLabJob(freshInput);
      const freshWorker = StandInWorker.latest;
      expect(freshWorker).not.toBe(oldWorker);
      expect(freshWorker.postMessage).toHaveBeenCalledWith({ kind: "lab", input: freshInput });
      freshWorker.onmessage!({ data: { ok: true, result: freshResult } } as MessageEvent);
      await expect(fresh.promise).resolves.toBe(freshResult);

      if (reply === "success") staleMessage({ data: { ok: true, result: oldResult } } as MessageEvent);
      else if (reply === "failure") staleMessage({ data: { ok: false, error: "Late training failure" } } as MessageEvent);
      else if (reply === "onerror") staleError({ preventDefault() {} });
      else staleMessageError();

      await expect(old.promise).rejects.toBe(timeoutError);
      await expect(fresh.promise).resolves.toBe(freshResult);
      expect(oldWorker.terminate).toHaveBeenCalledTimes(1);
      expect(freshWorker.terminate).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
  it.each(["onerror", "onmessageerror"] as const)("rejects %s and allows a fresh job", async (event) => {
    vi.stubGlobal("Worker", StandInWorker);
    const task = createSourceJob("test");
    StandInWorker.latest[event]!({ preventDefault() {} });
    await expect(task.promise).rejects.toThrow();
    expect(StandInWorker.latest.terminate).toHaveBeenCalledOnce();
    const fresh = createSourceJob("test");
    StandInWorker.latest.onmessage!({ data: { ok: true, result: { output: [], cycles: 1 } } } as MessageEvent);
    await expect(fresh.promise).resolves.toEqual({ output: [], cycles: 1 });
  });
});
