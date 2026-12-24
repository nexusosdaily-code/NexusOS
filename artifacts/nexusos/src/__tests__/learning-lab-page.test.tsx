// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LearningLabPage from "../pages/learning-lab";
import { DEFAULT_LAB_INPUT, runLab } from "../lib/learning-lab-core";

const jobs = vi.hoisted(() => ({ lab: vi.fn(), source: vi.fn() }));
vi.mock("@/lib/learning-lab", async () => {
  const core = await import("../lib/learning-lab-core");
  return { DEFAULT_LAB_INPUT: core.DEFAULT_LAB_INPUT, createLabJob: jobs.lab, createSourceJob: jobs.source };
});
vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: () => {} }));
vi.mock("wouter", () => ({
  Link: ({ href, ...props }: React.ComponentProps<"a">) => <a href={href} {...props} />,
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const train = () => fireEvent.click(screen.getByRole("button", { name: "Train and evaluate" }));
const result = runLab(DEFAULT_LAB_INPUT);
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject, cancel: vi.fn() };
}

class TrainingWorker {
  static latest: TrainingWorker;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { TrainingWorker.latest = this; }
}

describe("Learning Lab page integration", () => {
  it("opens a local-only experiment without running or uploading anything", () => {
    const fetch = vi.spyOn(window, "fetch");
    render(<LearningLabPage />);
    expect(jobs.lab).not.toHaveBeenCalled();
    expect(jobs.source).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /IDE/ })).toHaveAttribute("href", "/spectral-ide");
    expect(screen.getByRole("link", { name: /Translator/ })).toHaveAttribute("href", "/ce-se-pipeline");
    fetch.mockRestore();
  });

  it("shows real library model, stages and held-out results after completion", async () => {
    jobs.lab.mockReturnValue({ promise: Promise.resolve(result), cancel: vi.fn() });
    render(<LearningLabPage />);
    train();
    await screen.findByRole("heading", { name: "What the model learned" });
    expect(screen.getByLabelText("Generated source stage").children).toHaveLength(2);
    expect(screen.getByLabelText("Editable WLS source")).toHaveValue(result.sources[0].source);
    expect(screen.getAllByText("match")).toHaveLength(2);
  });

  it.each(["Training data", "Held-out evaluation", "Learning rate (.001–1.000)"])("invalidates completed results on %s edits", async (label) => {
    jobs.lab.mockReturnValue({ promise: Promise.resolve(result), cancel: vi.fn() });
    render(<LearningLabPage />);
    train();
    await screen.findByRole("heading", { name: "What the model learned" });
    const input = screen.getByLabelText(label);
    fireEvent.change(input, { target: { value: label.startsWith("Learning") ? "0.500" : "[]" } });
    expect(screen.queryByRole("heading", { name: "What the model learned" })).not.toBeInTheDocument();
  });

  it("cancels on input changes and ignores an obsolete job that later succeeds", async () => {
    const pending = deferred<typeof result>();
    jobs.lab.mockReturnValue(pending);
    render(<LearningLabPage />);
    train();
    fireEvent.change(screen.getByLabelText("Training data"), { target: { value: "[]" } });
    expect(pending.cancel).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(result));
    expect(screen.queryByRole("heading", { name: "What the model learned" })).not.toBeInTheDocument();
  });

  it("cancels on explicit cancel and unmount", () => {
    const pending = deferred<typeof result>();
    jobs.lab.mockReturnValue(pending);
    const view = render(<LearningLabPage />);
    train();
    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }));
    expect(pending.cancel).toHaveBeenCalledOnce();
    train();
    view.unmount();
    expect(pending.cancel).toHaveBeenCalledTimes(2);
  });

  it("shows execution failures without results and allows recovery", async () => {
    jobs.lab.mockReturnValueOnce({ promise: Promise.reject(new Error("Unsupported training input")), cancel: vi.fn() })
      .mockReturnValueOnce({ promise: Promise.resolve(result), cancel: vi.fn() });
    render(<LearningLabPage />);
    train();
    expect(await screen.findByRole("alert")).toHaveTextContent("Unsupported training input");
    expect(screen.queryByRole("heading", { name: "What the model learned" })).not.toBeInTheDocument();
    train();
    await screen.findByRole("heading", { name: "What the model learned" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["success", "failure", "onerror", "onmessageerror"] as const)(
    "keeps fresh training results when a timed-out worker delivers late %s",
    async (reply) => {
      // Exercise the real job deadline/settlement, not a manually rejected deferred.
      const { createLabJob } = await vi.importActual<typeof import("../lib/learning-lab")>("../lib/learning-lab");
      vi.useFakeTimers();
      vi.stubGlobal("Worker", TrainingWorker);
      jobs.lab.mockImplementation(createLabJob);
      const view = render(<LearningLabPage />);
      train();
      const oldJob = jobs.lab.mock.results[0].value as ReturnType<typeof createLabJob>;
      const oldWorker = TrainingWorker.latest;
      const staleMessage = oldWorker.onmessage!;
      const staleError = oldWorker.onerror!;
      const staleMessageError = oldWorker.onmessageerror!;
      const rejected = expect(oldJob.promise).rejects.toThrow("10-second deadline");
      await act(async () => { await vi.advanceTimersByTimeAsync(9_999); });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(oldWorker.terminate).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Training locally…" })).toBeDisabled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      await rejected;
      const timeoutError = await oldJob.promise.catch(error => error);
      expect(screen.getByRole("alert")).toHaveTextContent("10-second deadline");
      expect(screen.queryByRole("heading", { name: "What the model learned" })).not.toBeInTheDocument();
      expect(oldWorker.terminate).toHaveBeenCalledTimes(1);

      const freshInput = { ...DEFAULT_LAB_INPUT,
        evaluationText: '[{"x1":"-0.250","x2":"-0.250","label":0}]' };
      const freshResult = runLab(freshInput);
      expect(freshResult.predictions).not.toEqual(result.predictions);
      fireEvent.change(screen.getByLabelText("Held-out evaluation"), { target: { value: freshInput.evaluationText } });
      train();
      const freshJob = jobs.lab.mock.results[1].value as ReturnType<typeof createLabJob>;
      const freshWorker = TrainingWorker.latest;
      expect(jobs.lab).toHaveBeenCalledTimes(2);
      expect(jobs.lab).toHaveBeenLastCalledWith(freshInput);
      expect(freshWorker).not.toBe(oldWorker);
      await act(async () => {
        freshWorker.onmessage!({ data: { ok: true, result: freshResult } } as MessageEvent);
      });
      expect(screen.getByRole("heading", { name: "What the model learned" })).toBeInTheDocument();
      expect(screen.getAllByText("match")).toHaveLength(1);
      expect(screen.getByLabelText("Editable WLS source")).toHaveValue(freshResult.sources[0].source);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      const freshMarkup = view.container.innerHTML;

      await act(async () => {
        if (reply === "success") staleMessage({ data: { ok: true, result } } as MessageEvent);
        else if (reply === "failure") staleMessage({ data: { ok: false, error: "Late training failure" } } as MessageEvent);
        else if (reply === "onerror") staleError({ preventDefault() {} });
        else staleMessageError();
      });

      await expect(oldJob.promise).rejects.toBe(timeoutError);
      await expect(freshJob.promise).resolves.toBe(freshResult);
      expect(view.container.innerHTML).toBe(freshMarkup);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Train and evaluate" })).toBeEnabled();
      view.unmount();
      expect(oldWorker.terminate).toHaveBeenCalledTimes(1);
      expect(freshWorker.terminate).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(jobs.source).not.toHaveBeenCalled();
    },
  );
});
