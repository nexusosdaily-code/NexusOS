import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHANNEL_LAB_API, FALLBACK, PRIMARY, runChannelLab } from "@shared/wls-channel-lab";
import { createChannelLabDraft, createChannelLabFile } from "@/lib/wls-channel-lab-custom";
import { WlsChannelLab } from "./wls-channel-lab";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openEditor(scenario?: string) {
  render(<WlsChannelLab />);
  fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
  if (scenario) fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: scenario } });
  fireEvent.click(screen.getByRole("button", { name: "Edit this scenario" }));
  return screen.getByRole("button", { name: "Run custom scenario" });
}

function unsavedEditsDialog() {
  return within(screen.getByRole("alertdialog", { name: "Unsaved scenario edits" }));
}

describe("WLS Channel Simulator controls", () => {
  it("steps to the losing branch, highlights the source, and replays the trace", () => {
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    const step = screen.getByRole("button", { name: "Step" });
    for (let i = 0; i < 10; i++) fireEvent.click(step);
    const current = screen.getByRole("status", { name: "Current VM step" });
    expect(current).toHaveTextContent(`Program B · line 6 · JFALSE`);
    expect(current).toHaveTextContent(`${PRIMARY} has occupation 1. The empty-channel test failed; skip the claim.`);
    const source = screen.getByRole("list", { name: "Program B source lines" });
    expect(within(source).getAllByRole("listitem", { current: "step" })[0]).toHaveTextContent("resonate when primary_state.occupation == 0");
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(current).toHaveTextContent(`Read occupation 1 at ${PRIMARY}`);
    fireEvent.click(screen.getByRole("button", { name: "Run to end" }));
    expect(screen.getByText(`Program B: claimed ${FALLBACK} (fallback)`)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }));
    expect(current).toHaveTextContent("Ready to run");
  });

  it("does not report a match for an outdated response or a failed server read", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => runChannelLab("a-first") })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => runChannelLab("fallback-occupied") });
    vi.stubGlobal("fetch", fetcher);
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "fallback-occupied" } });
    const compare = screen.getByRole("button", { name: "Compare browser & server" });
    fireEvent.click(compare);
    expect(await screen.findByText("Mismatch: the server returned a different trace.")).toBeVisible();
    expect(fetcher).toHaveBeenLastCalledWith(`${CHANNEL_LAB_API}/fallback-occupied`, expect.objectContaining({ cache: "no-store" }));
    fireEvent.click(compare);
    expect(await screen.findByText(/Server comparison unavailable/)).toBeVisible();
    fireEvent.click(compare);
    expect(await screen.findByText(/Match: browser and server produced the same steps/)).toBeVisible();
  });

  it("ignores a pending comparison response after switching scenarios", async () => {
    let resolveOld!: (value: { ok: true; json: () => Promise<unknown> }) => void;
    const oldResponse = new Promise<{ ok: true; json: () => Promise<unknown> }>(resolve => { resolveOld = resolve; });
    const fetcher = vi.fn().mockReturnValueOnce(oldResponse)
      .mockResolvedValueOnce({ ok: true, json: async () => runChannelLab("b-first") });
    vi.stubGlobal("fetch", fetcher);
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    const compare = screen.getByRole("button", { name: "Compare browser & server" });
    fireEvent.click(compare);
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "b-first" } });
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => resolveOld({ ok: true, json: async () => runChannelLab("a-first") }));
    expect(screen.queryByText(/Match: browser and server/)).not.toBeInTheDocument();
    fireEvent.click(compare);
    expect(await screen.findByText(/Match: browser and server/)).toBeVisible();
  });

  it("uses edited coordinates and occupations in the trace without sending them to the server", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => runChannelLab("b-first") });
    vi.stubGlobal("fetch", fetcher);
    const run = openEditor("b-first");
    fireEvent.click(run);
    expect(screen.getByText(`Program B: returned {"program":"B","choice":"primary","coordinate":"${PRIMARY}"}`)).toBeVisible();

    fireEvent.change(screen.getByLabelText("Preferred coordinate"), { target: { value: "Ψ( 28, 8, V )" } });
    fireEvent.change(screen.getByLabelText("Fallback starting occupation"), { target: { value: "2" } });
    expect(screen.queryByRole("status", { name: "Current VM step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Compare browser & server" })).not.toBeInTheDocument();
    fireEvent.click(run);
    expect(screen.getByText('Program B: returned {"program":"B","choice":"primary","coordinate":"Ψ(28,8,V)"}')).toBeVisible();
    expect(screen.getByText('Program A: returned {"program":"A","choice":"no channel","coordinate":null}')).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }));
    expect(screen.getByText("Empty (0)")).toBeVisible();
    expect(screen.getByText("Occupied (2)")).toBeVisible();
    const step = screen.getByRole("button", { name: "Step" });
    for (let i = 0; i < 5; i++) fireEvent.click(step);
    expect(screen.getByRole("status", { name: "Current VM step" })).toHaveTextContent("Ψ(28,8,V) changed from 0 to 1.");
    expect(fetcher).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Back to built-in scenarios" }));
    fireEvent.click(unsavedEditsDialog().getByRole("button", { name: "Discard edits" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare browser & server" }));
    expect(await screen.findByText(/Match: browser and server/)).toBeVisible();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${CHANNEL_LAB_API}/b-first`, {
      cache: "no-store", signal: expect.any(AbortSignal),
    });
  });

  it("opens a saved scenario only after validation and keeps the built-in comparison separate", async () => {
    let resolveComparison!: (value: { ok: true; json: () => Promise<unknown> }) => void;
    const fetcher = vi.fn().mockReturnValueOnce(new Promise(resolve => { resolveComparison = resolve; }))
      .mockResolvedValueOnce({ ok: true, json: async () => runChannelLab("fallback-occupied") });
    vi.stubGlobal("fetch", fetcher);
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    fireEvent.change(screen.getByLabelText("Scenario"), { target: { value: "fallback-occupied" } });
    const compare = screen.getByRole("button", { name: "Compare browser & server" });
    fireEvent.click(compare);

    const open = screen.getByRole("button", { name: "Open saved scenario" });
    const input = screen.getByLabelText<HTMLInputElement>("Scenario file");
    const picker = vi.spyOn(input, "click").mockImplementation(() => {});
    fireEvent.click(open);
    expect(picker).toHaveBeenCalledTimes(1);

    const draft = createChannelLabDraft("b-first");
    draft.channels.preferred = { coordinate: "Ψ( 28, 8, V )", occupation: "003" };
    draft.sources.A = 'WLS-CORE/1\ncollapse "saved A"';
    draft.sources.B = 'WLS-CORE/1\ncollapse "saved B"';
    const text = await createChannelLabFile({ draft, scenario: "b-first" }).text();
    const file = new File([text], "Competition · Ψ.json");
    let finishRead!: (text: string) => void;
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    fireEvent.change(input, { target: { files: [file] } });
    expect(screen.getByText("Reading scenario file…")).toBeVisible();
    expect(compare).toBeVisible();
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(false);
    expect(screen.queryByRole("heading", { name: "Custom scenario" })).not.toBeInTheDocument();
    expect(screen.queryByText("Competition · Ψ.json")).not.toBeInTheDocument();

    await act(async () => finishRead(text));
    expect(await screen.findByText(/Scenario imported/)).toBeVisible();
    expect(screen.getByText("Competition · Ψ.json")).toBeVisible();
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => resolveComparison({ ok: true, json: async () => runChannelLab("fallback-occupied") }));
    expect(screen.queryByRole("button", { name: "Compare browser & server" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Current VM step" })).not.toBeInTheDocument();
    expect(screen.getByText(/Program B runs first, then Program A/)).toBeVisible();
    expect(screen.getByLabelText("Preferred coordinate")).toHaveValue(draft.channels.preferred.coordinate);
    expect(screen.getByLabelText("Preferred coordinate")).toHaveFocus();
    expect(screen.getByLabelText("Preferred starting occupation")).toHaveValue("003");
    expect(screen.getByLabelText("Program A WLS source")).toHaveValue(draft.sources.A);
    expect(screen.getByLabelText("Program B WLS source")).toHaveValue(draft.sources.B);
    fireEvent.click(screen.getByRole("button", { name: "Run custom scenario" }));
    expect(screen.getByText('Program B: returned "saved B"')).toBeVisible();
    const builtInComparison = [`${CHANNEL_LAB_API}/fallback-occupied`, { cache: "no-store", signal: expect.any(AbortSignal) }];
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(...builtInComparison);

    fireEvent.click(screen.getByRole("button", { name: "Back to built-in scenarios" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open saved scenario" })).toHaveFocus();
    expect(screen.getByLabelText("Scenario")).toHaveValue("fallback-occupied");
    expect(screen.queryByText("Competition · Ψ.json")).not.toBeInTheDocument();
    expect(screen.queryByText(/Match: browser and server/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compare browser & server" }));
    expect(await screen.findByText(/Match: browser and server/)).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith(...builtInComparison);
  });

  it("leaves the built-in trace intact on cancellation or rejection and retries the same filename", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    const status = screen.getByRole("status", { name: "Current VM step" });
    const step = status.textContent;
    const input = screen.getByLabelText("Scenario file");
    fireEvent.change(input, { target: { files: [] } });
    expect(status).toHaveTextContent(step!);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    const draft = createChannelLabDraft("b-first");
    const file = await createChannelLabFile({ draft, scenario: "b-first" }).text();
    const invalid = JSON.parse(file);
    invalid.channels.fallback.coordinate = draft.channels.preferred.coordinate;
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(invalid)], "scenario.json")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose two different coordinates");
    expect(status).toHaveTextContent(step!);
    expect(screen.getByLabelText("Scenario")).toHaveValue("a-first");
    expect(screen.getByRole("button", { name: "Compare browser & server" })).toBeEnabled();
    expect(screen.queryByRole("heading", { name: "Custom scenario" })).not.toBeInTheDocument();

    fireEvent.change(input, { target: { files: [new File([file], "scenario.json")] } });
    expect(await screen.findByRole("heading", { name: "Custom scenario" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(["Edit this scenario", "Close simulator"])("does not reopen a pending file after choosing %s", async action => {
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    const text = await createChannelLabFile({ draft: createChannelLabDraft("b-first"), scenario: "b-first" }).text();
    const file = new File([text], "scenario.json");
    let finishRead!: (text: string) => void;
    vi.spyOn(file, "text").mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    fireEvent.change(screen.getByLabelText("Scenario file"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: action }));
    if (action === "Close simulator") fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));

    await act(async () => finishRead(text));
    expect(screen.queryByText(/Scenario imported|Reading scenario file|Opened file:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Program B runs first, then Program A/)).not.toBeInTheDocument();
    if (action === "Edit this scenario") {
      expect(screen.getByText(/Program A runs first, then Program B/)).toBeVisible();
    } else {
      expect(screen.getByRole("button", { name: "Open saved scenario" })).toBeVisible();
    }
  });

  it.each([
    { exit: "Back to built-in scenarios", label: "Preferred starting occupation", value: "3", staysOpen: true },
    { exit: "Close simulator", label: "Program B WLS source", value: 'WLS-CORE/1\ncollapse "edited"', staysOpen: false },
  ])("lets learners keep or discard edits before using $exit", async ({ exit, label, value, staysOpen }) => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const run = openEditor("b-first");
    const field = screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
    const original = field.value;
    fireEvent.change(field, { target: { value } });
    fireEvent.click(run);
    const trace = screen.getByRole("status", { name: "Current VM step" });
    const exitButton = screen.getByRole("button", { name: exit });

    fireEvent.click(exitButton);
    const keepEditing = unsavedEditsDialog().getByRole("button", { name: "Keep editing" });
    expect(keepEditing).toHaveFocus();
    fireEvent.click(keepEditing);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(exitButton).toHaveFocus());
    expect(field).toBeVisible();
    expect(field).toHaveValue(value);
    expect(trace).toBeVisible();

    fireEvent.click(exitButton);
    fireEvent.click(unsavedEditsDialog().getByRole("button", { name: "Discard edits" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(field).not.toBeInTheDocument();
    if (staysOpen) {
      expect(screen.getByLabelText("Scenario")).toHaveValue("b-first");
      await waitFor(() => expect(screen.getByRole("button", { name: "Edit this scenario" })).toHaveFocus());
    } else {
      const open = screen.getByRole("button", { name: "Open simulator" });
      await waitFor(() => expect(open).toHaveFocus());
      expect(open).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(open);
      expect(screen.getByLabelText("Scenario")).toHaveValue("a-first");
    }
    fireEvent.click(screen.getByRole("button", { name: "Edit this scenario" }));
    expect(screen.getByLabelText(label)).toHaveValue(original);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("closes a saved file without a warning after its edits are reverted", async () => {
    render(<WlsChannelLab />);
    fireEvent.click(screen.getByRole("button", { name: "Open simulator" }));
    const draft = createChannelLabDraft("b-first");
    draft.sources.A = 'WLS-CORE/1\ncollapse "saved text"';
    const text = await createChannelLabFile({ draft, scenario: "b-first" }).text();
    fireEvent.change(screen.getByLabelText("Scenario file"), { target: { files: [new File([text], "saved.json")] } });
    await screen.findByText(/Scenario imported/);
    const field = screen.getByLabelText("Program A WLS source");
    fireEvent.change(field, { target: { value: "different text" } });
    fireEvent.change(field, { target: { value: draft.sources.A } });

    fireEvent.click(screen.getByRole("button", { name: "Close simulator" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open simulator" })).toHaveAttribute("aria-expanded", "false");
  });

  it("warns about edits after an export even when another export fails", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local-scenario");
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    openEditor();
    const source = screen.getByLabelText("Program A WLS source");
    const exportButton = screen.getByRole("button", { name: "Export scenario" });
    fireEvent.change(source, { target: { value: 'WLS-CORE/1\ncollapse "exported"' } });
    fireEvent.click(exportButton);
    expect(download).toHaveBeenCalledTimes(1);

    fireEvent.change(source, { target: { value: 'WLS-CORE/1\ncollapse "not exported"' } });
    download.mockImplementationOnce(() => { throw new Error("Download failed."); });
    fireEvent.click(exportButton);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not export the scenario.");
    fireEvent.click(screen.getByRole("button", { name: "Back to built-in scenarios" }));
    expect(unsavedEditsDialog().getByRole("button", { name: "Keep editing" })).toBeVisible();
  });

  it("exports and reopens both sources, channel settings and order without running or uploading the file", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => runChannelLab("a-first") });
    vi.stubGlobal("fetch", fetcher);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local-scenario");
    const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    openEditor("b-first");
    const values = {
      "Preferred coordinate": "Ψ( 28, 8, V )",
      "Preferred starting occupation": "003",
      "Fallback coordinate": "Ψ(19,4,H)",
      "Fallback starting occupation": "7",
      "Program A WLS source": 'WLS-CORE/1\ncollapse "A · Ψ"',
      "Program B WLS source": 'WLS-CORE/1\ncollapse "B · Ψ"',
    };
    for (const [label, value] of Object.entries(values)) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Export scenario" }));
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.contexts[0]).toMatchObject({ download: "wls-channel-scenario.json", href: "blob:local-scenario" });
    expect(createUrl).toHaveBeenCalledTimes(1);
    const text = await (createUrl.mock.calls[0][0] as Blob).text();
    expect(JSON.parse(text)).toEqual({
      format: "WLS-CHANNEL-SCENARIO/1",
      scenario: "b-first",
      channels: {
        preferred: { coordinate: values["Preferred coordinate"], occupation: values["Preferred starting occupation"] },
        fallback: { coordinate: values["Fallback coordinate"], occupation: values["Fallback starting occupation"] },
      },
      sources: { A: values["Program A WLS source"], B: values["Program B WLS source"] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Close simulator" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open simulator" })).toHaveAttribute("aria-expanded", "false");
    cleanup();
    const run = openEditor();
    fireEvent.click(run);
    expect(screen.getByText("Simulation complete")).toBeVisible();
    const input = screen.getByLabelText<HTMLInputElement>("Scenario file");
    const picker = vi.spyOn(input, "click").mockImplementation(() => {});
    const basename = "私の scenario · Ψ.json";
    expect(screen.queryByText("Opened file:")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Import scenario" }));
    expect(picker).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { files: [new File([text], basename, { type: "application/json" })] } });
    expect(await screen.findByText(/Scenario imported/)).toBeVisible();
    expect(screen.getByText(basename)).toBeVisible();
    expect(screen.queryByText("Simulation complete")).not.toBeInTheDocument();
    expect(screen.getByText(/Program B runs first, then Program A/)).toBeVisible();
    for (const [label, value] of Object.entries(values)) expect(screen.getByLabelText(label)).toHaveValue(value);
    expect(screen.queryByRole("button", { name: "Compare browser & server" })).not.toBeInTheDocument();

    fireEvent.click(run);
    expect(screen.getByText('Program B: returned "B · Ψ"')).toBeVisible();
    expect(screen.getByText('Program A: returned "A · Ψ"')).toBeVisible();
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.getByText(basename)).toBeVisible();
    expect(screen.getByText("Simulation complete")).toBeVisible();

    const rejectedName = "rejected.json";
    fireEvent.change(input, { target: { files: [new File(["{"], rejectedName)] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The selected file is not valid JSON.");
    expect(screen.getByText(basename)).toBeVisible();
    expect(screen.queryByText(rejectedName)).not.toBeInTheDocument();
    expect(screen.getByText("Simulation complete")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Export scenario" }));
    expect(screen.getByText(basename)).toBeVisible();
    expect(download.mock.contexts[1]).toMatchObject({ download: "wls-channel-scenario.json" });
    expect(await (createUrl.mock.calls[1][0] as Blob).text()).toBe(text);
    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }));
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(screen.getByRole("status", { name: "Current VM step" })).toHaveTextContent("Program B · line 2");

    const replacement = "another-saved-scenario.json";
    fireEvent.change(input, { target: { files: [new File([text], replacement)] } });
    expect(await screen.findByText(replacement)).toBeVisible();
    expect(screen.queryByText(basename)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Preferred starting occupation"), { target: { value: "4" } });
    expect(screen.getByText(replacement)).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
    const back = screen.getByRole("button", { name: "Back to built-in scenarios" });
    fireEvent.click(back);
    fireEvent.click(unsavedEditsDialog().getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(back).toHaveFocus());
    expect(screen.getByText(replacement)).toBeVisible();
    expect(screen.getByLabelText("Preferred starting occupation")).toHaveValue("4");
    fireEvent.click(back);
    fireEvent.click(unsavedEditsDialog().getByRole("button", { name: "Discard edits" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit this scenario" }));
    expect(screen.getByRole("heading", { name: "Custom scenario" })).toBeVisible();
    expect(screen.queryByText("Opened file:")).not.toBeInTheDocument();
    expect(screen.queryByText(replacement)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to built-in scenarios" }));
    fireEvent.click(screen.getByRole("button", { name: "Compare browser & server" }));
    expect(await screen.findByText(/Match: browser and server/)).toBeVisible();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${CHANNEL_LAB_API}/a-first`, {
      cache: "no-store", signal: expect.any(AbortSignal),
    });
  });

  it("still warns about unsaved edits after rejecting a scenario file, but not after accepting a replacement", async () => {
    openEditor();
    const sourceLabel = "Program A WLS source";
    const occupationLabel = "Preferred starting occupation";
    const editedSource = 'WLS-CORE/1\ncollapse "unsaved draft"';
    fireEvent.change(screen.getByLabelText(sourceLabel), { target: { value: editedSource } });
    fireEvent.change(screen.getByLabelText(occupationLabel), { target: { value: "3" } });

    const replacement = createChannelLabDraft("b-first");
    replacement.sources.A = 'WLS-CORE/1\ncollapse "saved replacement"';
    const validText = await createChannelLabFile({ draft: replacement, scenario: "b-first" }).text();
    const invalid = JSON.parse(validText);
    invalid.channels.fallback.coordinate = invalid.channels.preferred.coordinate;
    const input = screen.getByLabelText("Scenario file");
    fireEvent.change(input, { target: { files: [new File([JSON.stringify(invalid)], "rejected.json")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose two different coordinates");

    fireEvent.click(screen.getByRole("button", { name: "Close simulator" }));
    fireEvent.click(unsavedEditsDialog().getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText(sourceLabel)).toBeVisible();
    expect(screen.getByLabelText(sourceLabel)).toHaveValue(editedSource);
    expect(screen.getByLabelText(occupationLabel)).toHaveValue("3");

    fireEvent.change(input, { target: { files: [new File([validText], "replacement.json")] } });
    expect(await screen.findByText(/Scenario imported/)).toBeVisible();
    expect(screen.getByText("replacement.json")).toBeVisible();
    expect(screen.getByLabelText(sourceLabel)).toHaveValue(replacement.sources.A);
    expect(screen.getByLabelText(occupationLabel)).toHaveValue(replacement.channels.preferred.occupation);

    fireEvent.click(screen.getByRole("button", { name: "Close simulator" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open simulator" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("heading", { name: "Custom scenario" })).not.toBeInTheDocument();
  });

  it("keeps the draft and trace on invalid import, and allows a corrected file to be retried", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const run = openEditor();
    const input = screen.getByLabelText<HTMLInputElement>("Scenario file");
    const source = screen.getByLabelText<HTMLTextAreaElement>("Program A WLS source");
    const originalSource = source.value;
    fireEvent.click(run);
    fireEvent.change(input, { target: { files: [new File(["{"], "scenario.json")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("The selected file is not valid JSON");
    expect(screen.getByText("Simulation complete")).toBeVisible();
    expect(source).toHaveValue(originalSource);
    expect(screen.getByText(/Program A runs first, then Program B/)).toBeVisible();

    const { channels, sources } = createChannelLabDraft("b-first");
    sources.B = "WLS-CORE/1\ncollapse $";
    fireEvent.change(input, { target: { files: [new File([JSON.stringify({
      format: "WLS-CHANNEL-SCENARIO/1", scenario: "b-first", channels, sources,
    })], "scenario.json")] } });
    expect(await screen.findByText(/Scenario imported/)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Program B WLS source")).toHaveValue(sources.B);
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent('Program B — Line 2: unsupported WLS token "$"');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("runs the edited branch and highlights the actual WLS source line", () => {
    const run = openEditor();
    const source = screen.getByLabelText<HTMLTextAreaElement>("Program A WLS source");
    fireEvent.click(run);
    expect(screen.getByText(`Program A: returned {"program":"A","choice":"primary","coordinate":"${PRIMARY}"}`)).toBeVisible();

    fireEvent.change(source, { target: { value: source.value.replace("primary_state.occupation == 0", "primary_state.occupation == 1") } });
    fireEvent.click(run);
    expect(screen.getByText(`Program A: returned {"program":"A","choice":"fallback","coordinate":"${FALLBACK}"}`)).toBeVisible();
    expect(screen.getByText(`Program B: returned {"program":"B","choice":"primary","coordinate":"${PRIMARY}"}`)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Reset trace" }));
    const step = screen.getByRole("button", { name: "Step" });
    for (let i = 0; i < 4; i++) fireEvent.click(step);
    const current = screen.getByRole("status", { name: "Current VM step" });
    expect(current).toHaveTextContent("Program A · line 6 · JFALSE");
    expect(current).toHaveTextContent("Condition failed; skip the branch.");
    expect(current).toHaveTextContent("Next: program A, line 10");
    const highlighted = within(screen.getByRole("list", { name: "Program A source lines" })).getByRole("listitem", { current: "step" });
    expect(highlighted).toHaveTextContent("resonate when primary_state.occupation == 1");
  });

  it("reports readable source errors and lets the learner correct the same draft", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const run = openEditor();
    const input = screen.getByLabelText<HTMLTextAreaElement>("Program B WLS source");
    fireEvent.click(run);
    expect(screen.getByText("Simulation complete")).toBeVisible();

    fireEvent.change(input, { target: { value: "WLS-CORE/1\ncollapse $" } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent('Program B — Line 2: unsupported WLS token "$"');
    expect(screen.queryByText("Simulation complete")).not.toBeInTheDocument();
    expect(input).toHaveValue("WLS-CORE/1\ncollapse $");

    fireEvent.change(input, { target: { value: 'WLS-CORE/1\ncollapse "fixed"' } });
    fireEvent.click(run);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText('Program B: returned "fixed"')).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid starting state, oversized runs and unavailable host capabilities", () => {
    const run = openEditor();
    const fallback = screen.getByLabelText("Fallback coordinate");
    fireEvent.change(fallback, { target: { value: PRIMARY } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("Choose two different coordinates");
    fireEvent.change(fallback, { target: { value: FALLBACK } });
    const occupation = screen.getByLabelText("Preferred starting occupation");
    fireEvent.change(occupation, { target: { value: "-1" } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("Preferred starting occupation must be a non-negative whole number");
    fireEvent.change(occupation, { target: { value: "0" } });

    const source = screen.getByLabelText("Program A WLS source");
    fireEvent.change(source, { target: { value: " ".repeat(4_096) + "x" } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("Program A — Use at most 4096 characters and 120 lines.");
    fireEvent.change(source, { target: { value: `WLS-CORE/1\n${`x:=${"1+".repeat(12)}1\n`.repeat(100)}` } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("2048-cycle safety limit");
    fireEvent.change(source, { target: {
      value: `WLS-CORE/1\npair := effect.entangle(preferred_coordinate, fallback_coordinate)\n${"propagate over pair {\n".repeat(7)}x := 1\n${"}\n".repeat(7)}`,
    } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("256-step trace limit");

    fireEvent.change(source, { target: { value: "WLS-CORE/1\nhost.unavailable()" } });
    fireEvent.click(run);
    expect(screen.getByRole("alert")).toHaveTextContent("Program A — Line 2: WLS capability is not connected: host.unavailable");
    expect(screen.queryByRole("status", { name: "Current VM step" })).not.toBeInTheDocument();
  });
});
