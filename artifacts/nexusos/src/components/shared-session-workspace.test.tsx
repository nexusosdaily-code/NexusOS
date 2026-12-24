import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SharedSessionWorkspace from "./shared-session-workspace";
import { runLab, DEFAULT_LAB_INPUT } from "@/lib/learning-lab-core";

const owned = vi.hoisted(() => ({
  mediaMount: vi.fn(), mediaClose: vi.fn(), transferMount: vi.fn(), transferClose: vi.fn(),
}));
vi.mock("./p2p-file-exchange", async () => {
  const { useEffect, useState } = await import("react");
  return { default: () => {
    const [accepted, setAccepted] = useState(false);
    useEffect(() => { owned.transferMount(); return owned.transferClose; }, []);
    return <button onClick={() => setAccepted(true)}>{accepted ? "Accepted transfer" : "Accept fixture file"}</button>;
  } };
});
vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
function Media() {
  useEffect(() => { owned.mediaMount(); return owned.mediaClose; }, []);
  return <div>Existing call</div>;
}
class LocalWorker {
  static all: LocalWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminate = vi.fn();
  postMessage = vi.fn();
  constructor() { LocalWorker.all.push(this); }
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const latest = () => LocalWorker.all.at(-1)!;
const active = (sessionId = "room-a", account = "account-a") =>
  <SharedSessionWorkspace key={account} sessionId={sessionId} media={<Media />} />;
const open = () => { click("Files"); click("Accept fixture file"); click("Learning Lab"); };
const intact = () => {
  expect(owned.mediaMount).toHaveBeenCalledTimes(1);
  expect(owned.mediaClose).not.toHaveBeenCalled();
  expect(owned.transferMount).toHaveBeenCalledTimes(1);
  expect(owned.transferClose).not.toHaveBeenCalled();
  expect(screen.getByText("Accepted transfer")).toBeInTheDocument();
};

beforeEach(() => {
  vi.clearAllMocks();
  LocalWorker.all = [];
  vi.stubGlobal("Worker", LocalWorker);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("shared session resource ownership (synthetic component evidence)", () => {
  it("opens the Lab before a call and returns to setup without losing edits or accepted files", () => {
    render(<SharedSessionWorkspace><div>Room setup fixture</div></SharedSessionWorkspace>);
    expect(LocalWorker.all).toHaveLength(0);
    click("Files");
    click("Accept fixture file");
    click("Learning Lab");
    expect(screen.getByLabelText("Training data")).toBeVisible();
    expect(screen.getByText("Room setup fixture")).not.toBeVisible();
    fireEvent.change(screen.getByLabelText("Learning rate (.001–1.000)"), { target: { value: "0.250" } });
    click("Call");
    expect(screen.getByText("Room setup fixture")).toBeVisible();
    click("Files");
    expect(screen.getByText("Accepted transfer")).toBeVisible();
    click("Learning Lab");
    expect(screen.getByLabelText("Learning rate (.001–1.000)")).toHaveValue("0.250");
    expect(owned.transferMount).toHaveBeenCalledOnce();
    expect(owned.transferClose).not.toHaveBeenCalled();
    expect(LocalWorker.all).toHaveLength(0);
  });
  it("cancels a lobby Lab run when entering a room and starts that room with a fresh Lab", () => {
    const view = render(<SharedSessionWorkspace />);
    click("Learning Lab");
    click("Train and evaluate");
    const worker = latest();
    view.rerender(active());
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("Training data")).not.toBeInTheDocument();
    click("Learning Lab");
    expect(screen.getByLabelText("Training data")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument();
  });
  it("opens no worker or file owner until explicitly requested", () => {
    render(active());
    expect(LocalWorker.all).toHaveLength(0);
    expect(owned.transferMount).not.toHaveBeenCalled();
  });
  it("preserves owners and edited input while switching panels and training/cancelling", async () => {
    render(active()); open();
    fireEvent.change(screen.getByLabelText("Learning rate (.001–1.000)"), { target: { value: "0.250" } });
    click("Train and evaluate");
    const worker = latest();
    const stale = worker.onmessage!;
    click("Files"); click("Call"); click("Learning Lab");
    expect(screen.getByLabelText("Learning rate (.001–1.000)")).toHaveValue("0.250");
    expect(worker.terminate).not.toHaveBeenCalled();
    intact();
    click("Cancel run");
    await act(async () => stale({ data: { ok: true, result: runLab(DEFAULT_LAB_INPUT) } }));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(screen.queryByText("What the model learned")).not.toBeInTheDocument();
    intact();
  });
  it.each(["onerror", "onmessageerror", "deadline"] as const)("contains worker %s and permits recovery without closing unrelated owners", async failure => {
    vi.useFakeTimers();
    try {
      render(active()); open(); click("Train and evaluate");
      await act(async () => {
        if (failure === "deadline") await vi.advanceTimersByTimeAsync(10_000);
        else latest()[failure]!({ preventDefault() {} });
      });
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(latest().terminate).toHaveBeenCalledOnce();
      intact();
      click("Train and evaluate");
      await act(async () => latest().onmessage!({ data: { ok: true, result: runLab(DEFAULT_LAB_INPUT) } }));
      expect(screen.getByText("What the model learned")).toBeInTheDocument();
      intact();
    } finally { vi.useRealTimers(); }
  });
  it("leaves media and cancels only Lab workers, keeping an accepted file owner for the lobby and next room", async () => {
    const view = render(active()); open(); click("Train and evaluate");
    const worker = latest();
    const stale = worker.onmessage!;
    view.rerender(<SharedSessionWorkspace key="account-a"><div>Session lobby</div></SharedSessionWorkspace>);
    await act(async () => stale({ data: { ok: true, result: runLab(DEFAULT_LAB_INPUT) } }));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(owned.mediaClose).toHaveBeenCalledOnce();
    expect(owned.transferClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Learning Lab" })).toBeEnabled();
    click("Files");
    expect(screen.getByText("Accepted transfer")).toBeVisible();
    view.rerender(active("room-b", "account-a"));
    click("Learning Lab");
    expect(screen.queryByText("What the model learned")).not.toBeInTheDocument();
    expect(owned.transferMount).toHaveBeenCalledOnce();
  });
  it.each(["account-b", "signed-out"])("cleans up old owners on account boundary %s", async account => {
    const view = render(active()); open(); click("Train and evaluate");
    const worker = latest();
    await act(async () => view.rerender(
      <SharedSessionWorkspace key={account}><div>New account lobby</div></SharedSessionWorkspace>,
    ));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(owned.mediaClose).toHaveBeenCalledOnce();
    expect(owned.transferClose).toHaveBeenCalledOnce();
    expect(screen.queryByText("Accepted transfer")).not.toBeInTheDocument();
  });
  it("requires confirmation to close files and never closes the call with it", () => {
    render(active()); open(); click("Files");
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    click("Close file exchange");
    intact();
    confirm.mockReturnValue(true);
    click("Close file exchange");
    expect(owned.transferClose).toHaveBeenCalledOnce();
    expect(owned.mediaClose).not.toHaveBeenCalled();
  });
  it("unmount cancels the owned worker and releases both owners", async () => {
    const view = render(active()); open(); click("Train and evaluate");
    const worker = latest();
    await act(async () => view.unmount());
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(owned.mediaClose).toHaveBeenCalledOnce();
    expect(owned.transferClose).toHaveBeenCalledOnce();
  });
});
