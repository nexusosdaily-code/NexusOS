import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LearnPage from "../pages/learn";
import { getCollectionProgramSource } from "@shared/wls-library";
import { MAP_LIMITS, MAP_PROFILE } from "@shared/wls-map-vm";
import { COLLECTION_PROFILE } from "@shared/wls-collection-vm";
import setPackage from "../../../../scripts/fixtures/wls-set-package-v0-5.json";
import setSuite from "../../../../scripts/fixtures/wls-set-v0-5-smoke.json";

vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.umami; });

const cases = setSuite.cases.filter(example => example.program.startsWith("set."));
function selectProfile(value: string) {
  fireEvent.change(screen.getByLabelText("Execution profile / version"), { target: { value } });
}
function load(example: typeof cases[number]) {
  const option = screen.getByRole("option", { name: `${example.program} · ${example.name}` }) as HTMLOptionElement;
  fireEvent.change(screen.getByLabelText("Load map example"), { target: { value: option.value } });
}
function run() { fireEvent.click(screen.getByRole("button", { name: "Execute" })); }
function assertClear() {
  expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  expect(screen.getByRole("region", { name: "Compiled instructions" })).toHaveTextContent("No compiled program yet.");
  expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("No visits recorded.");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
}

describe("learner map-backed string Set examples", () => {
  it.each(cases)("loads canonical $program / $name and executes the exact fixture offline", example => {
    const fetch = vi.fn(() => { throw new Error("Network is unavailable"); });
    const track = vi.fn();
    vi.stubGlobal("fetch", fetch);
    window.umami = { track };
    render(<LearnPage />);
    selectProfile("string-sets");
    load(example);
    assertClear();
    expect(screen.getByLabelText("Map source")).toHaveValue(getCollectionProgramSource(example.program));
    expect(JSON.parse((screen.getByLabelText("Map JSON inputs") as HTMLTextAreaElement).value)).toEqual(example.inputs);
    expect(setPackage.programs).toContain(example.program);
    expect(setPackage.executionProfile).toBe(MAP_PROFILE);
    expect(setPackage.dependencies["wls.collections"]).toBe("0.5.0");
    const expectation = example.expect as { value?: unknown; error?: boolean };
    if (expectation.error) {
      expect(screen.getByTestId("set-expected")).toHaveTextContent("Execution error expected");
    } else {
      expect(JSON.parse(screen.getByTestId("set-expected").textContent!)).toEqual(expectation.value);
    }
    fireEvent.click(screen.getByRole("button", { name: "Compile" }));
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    expect(within(screen.getByRole("region", { name: "Compiled instructions" })).getAllByRole("row").length).toBeGreaterThan(2);
    run();
    if (expectation.error) {
      expect(screen.getByRole("alert")).toHaveTextContent(/Duplicate map input key|Map index out of range/);
      expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    } else {
      expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual(expectation.value);
      expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("RETURN");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it("makes Set projection discoverable with labelled keyboard-operable controls and explains its boundaries", async () => {
    const user = userEvent.setup();
    render(<LearnPage />);
    await user.selectOptions(screen.getByLabelText("Execution profile / version"), "string-sets");
    expect(screen.getByLabelText("Map source")).toHaveValue(getCollectionProgramSource("set.fromMap"));
    expect(screen.getByText(/String Sets use/)).toHaveTextContent(/unique Map keys.*empty output payloads.*Valid input payloads are intentionally discarded.*not a new VM Set type/);
    expect(screen.getByRole("region", { name: "Set fixture expected result" })).toHaveTextContent("not verification of edited source or inputs");
    expect(screen.getByLabelText("Map source")).toHaveAttribute("maxlength", String(MAP_LIMITS.sourceLength));
    expect(screen.getByLabelText("Map JSON inputs")).toHaveAttribute("maxlength", "16384");
    await user.selectOptions(screen.getByLabelText("Load map example"), screen.getByRole("option", { name: /set.union ·/ }));
    screen.getByRole("button", { name: "Execute" }).focus();
    await user.keyboard("{Enter}");
    expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual({ entries: [["b", ""], ["a", ""], ["c", ""]] });
  });

  it("retains both example families, clears stale results on load/edit, and resets across profiles", () => {
    render(<LearnPage />);
    selectProfile(MAP_PROFILE);
    load(cases[1]); run();
    load(cases[3]); assertClear(); run();
    fireEvent.change(screen.getByLabelText("Map JSON inputs"), { target: { value: "{}" } });
    assertClear();
    expect(screen.getByRole("region", { name: "Set fixture expected result" })).toHaveTextContent("bundled example");
    run();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Load map example"), { target: { value: "get" } });
    assertClear();
    expect(screen.queryByTestId("set-expected")).not.toBeInTheDocument();
    run();
    expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toBe("waves");
    selectProfile("string-sets"); assertClear();
    selectProfile(COLLECTION_PROFILE); assertClear();
    expect(screen.getByLabelText("Load collection example")).toHaveValue("add");
    selectProfile("string-sets"); assertClear();
    selectProfile("source-pipeline");
    expect(screen.queryByTestId("collection-source")).not.toBeInTheDocument();
  });

  it("keeps edited Set source under the same capability and cycle restrictions", () => {
    render(<LearnPage />);
    selectProfile("string-sets");
    for (const [source, error] of [
      ['WLS-MAP/1\nIMPORT ["network"]\nRETURN ["x"]', "Unknown map instruction"],
      ['WLS-MAP/1\n:loop\nJUMP ["loop"]\nRETURN ["x"]', "Map cycle limit"],
    ]) {
      fireEvent.change(screen.getByLabelText("Map source"), { target: { value: source } });
      run();
      expect(screen.getByRole("alert")).toHaveTextContent(error);
      expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    }
    load(cases[1]); assertClear(); run();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
