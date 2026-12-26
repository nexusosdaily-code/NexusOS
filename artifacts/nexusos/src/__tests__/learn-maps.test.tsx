import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import LearnPage from "../pages/learn";
import CollectionWorkspace from "../components/collection-workspace";
import { MAP_LIMITS, MAP_PROFILE } from "@shared/wls-map-vm";
import { COLLECTION_PROFILE } from "@shared/wls-collection-vm";
import { getCollectionProgramSource } from "@shared/wls-library";

vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function edit(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}
function run() { fireEvent.click(screen.getByRole("button", { name: "Run all" })); }
function load(key: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "Load map example" }), { target: { value: key } });
}
function assertClear() {
  expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  expect(screen.getByRole("region", { name: "Compiled instructions" })).toHaveTextContent("No compiled program yet.");
  expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("No visits recorded.");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
}
function openMap() {
  render(<LearnPage />);
  expect(screen.getByRole("option", { name: "Native maps · WLS-MAP/1" })).toBeInTheDocument();
  edit("workspace-profile", MAP_PROFILE);
}
const entries = [["topic", "waves"], ["level", "beginner"]];

describe("learner map profile", () => {
  it.each([
    ["set", "set", { entries: [...entries, ["language", "WLS"]] }],
    ["overwrite", "set", { entries: [["topic", "waves"], ["level", "intermediate"]] }],
    ["get", "get", "waves"],
    ["has", "has", false],
    ["delete", "delete", { entries: [["topic", "waves"]] }],
    ["size", "size", 2],
    ["keyAt", "keyAt", "level"],
    ["copy", "copy", { entries }],
    ["empty", "empty", { entries: [] }],
  ])("loads canonical %s source, compiles without running, and executes locally", (key, program, expected) => {
    const fetch = vi.fn(() => { throw new Error("No application/network capability"); });
    const track = vi.fn();
    vi.stubGlobal("fetch", fetch);
    window.umami = { track };
    try {
      openMap();
      load(key);
      assertClear();
      expect(screen.getByRole("textbox", { name: "Map source" })).toHaveValue(getCollectionProgramSource(`map.${program}`));
      fireEvent.click(screen.getByRole("button", { name: "Compile" }));
      expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
      const compiled = screen.getByRole("region", { name: "Compiled instructions" });
      expect(within(compiled).getAllByRole("row").length).toBeGreaterThan(2);
      fireEvent.click(screen.getByRole("button", { name: "Execute" }));
      expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual(expected);
      expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("RETURN");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(fetch).not.toHaveBeenCalled();
      // Do not mislabel map execution as the retained collection profile.
      expect(track).not.toHaveBeenCalled();
    } finally { delete window.umami; }
  });

  it("reports a missing key explicitly, then recovers via MAP_HAS", () => {
    openMap(); run();
    load("missing"); assertClear(); run();
    expect(screen.getByRole("alert")).toHaveTextContent("Map key is missing.");
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    load("has"); assertClear(); run();
    expect(screen.getByTestId("collection-output")).toHaveTextContent("false");
  });

  it("displays the map contract and budgets from the interpreter", () => {
    openMap();
    for (const [label, value] of [
      ["entries", "20"], ["chars / key", "256"], ["chars / value", "256"],
      ["instructions", "128"], ["cycles", "1024"], ["registers", "32"],
      ["logical memory bytes", "65,536"],
    ]) {
      expect(screen.getByText(label, { exact: true }).parentElement).toHaveTextContent(`${value} ${label}`);
    }
    expect(screen.getByText(/Maps use/)).toHaveTextContent('{"entries":[["key","value"]]}');
    expect(screen.getByRole("textbox", { name: "Map source" })).toHaveAttribute("maxlength", String(MAP_LIMITS.sourceLength));
    expect(screen.getByRole("textbox", { name: "Map JSON inputs" })).toHaveAttribute("maxlength", "16384");
  });

  it.each([
    ["{", "valid JSON"],
    ["null", "non-null JSON object"],
    ['{"map":{"topic":"waves"}}', "Invalid map value"],
    [JSON.stringify({ map: { entries: [["a", "x"], ["a", "y"]] } }), "Duplicate map input key"],
    [JSON.stringify({ map: { entries: Array.from({ length: 21 }, (_, i) => [String(i), "x"]) } }), "Invalid map entry array"],
    [JSON.stringify({ map: { entries: [["x".repeat(257), "v"]] } }), "Invalid map key or value"],
    [JSON.stringify({ map: { entries: [["k", "x".repeat(257)]] } }), "Invalid map key or value"],
    [" ".repeat(16385), "character limit"],
  ])("rejects invalid map inputs and clears prior results", (input, message) => {
    openMap(); run();
    edit("collection-inputs", input); run();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("No visits recorded");
  });

  it.each([
    [getCollectionProgramSource("recipient.count"), "Unsupported map source version"],
    ['WLS-MAP/1\nIMPORT ["fs"]\nRETURN ["map"]', "Unknown map instruction"],
    ['WLS-MAP/1\n:loop\nJUMP ["loop"]\nRETURN ["map"]', "Map cycle limit"],
    [`WLS-MAP/1\n${" ".repeat(8192)}`, "character limit"],
    [`WLS-MAP/1\n${'CONST ["x",0]\n'.repeat(128)}RETURN ["x"]`, "Map instruction limit"],
  ])("does not expand the selected profile or its execution budget", (source, message) => {
    openMap(); run(); edit("collection-source", source); run();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it("resets results, errors, source and inputs across map/list/Python switches", () => {
    openMap();
    const initialSource = (screen.getByTestId("collection-source") as HTMLTextAreaElement).value;
    for (const previous of ["success", "error"]) {
      if (previous === "error") load("missing");
      run();
      edit("workspace-profile", COLLECTION_PROFILE); assertClear();
      expect(screen.getByLabelText("Load collection example")).toHaveValue("add");
      expect((screen.getByTestId("collection-source") as HTMLTextAreaElement).value).toContain(COLLECTION_PROFILE);
      run();
      edit("workspace-profile", MAP_PROFILE); assertClear();
      expect(screen.getByLabelText("Load map example")).toHaveValue("set");
      expect(screen.getByTestId("collection-source")).toHaveValue(initialSource);
    }
    edit("workspace-profile", "source-pipeline");
    expect(screen.queryByTestId("collection-source")).not.toBeInTheDocument();
    edit("workspace-profile", MAP_PROFILE); assertClear();
  });

  it("also resets state when a host changes the workspace prop directly", () => {
    const view = render(<CollectionWorkspace />);
    run();
    view.rerender(<CollectionWorkspace profile={MAP_PROFILE} />);
    assertClear();
    load("missing"); run();
    view.rerender(<CollectionWorkspace profile={COLLECTION_PROFILE} />);
    assertClear();
  });

  it("directs map source pasted in the preview back to its explicit profile", () => {
    render(<LearnPage />);
    edit("code-input", getCollectionProgramSource("map.get"));
    expect(screen.getByTestId("pipeline-error")).toHaveTextContent("explicit WLS-MAP/1 profile");
    expect(screen.getByTestId("btn-run-all")).toBeDisabled();
    fireEvent.click(screen.getByTestId("lang-javascript"));
    edit("code-input", getCollectionProgramSource("map.get"));
    expect(screen.getByTestId("pipeline-error")).toHaveTextContent("explicit WLS-MAP/1 profile");
    expect(screen.getByTestId("btn-run-all")).toBeDisabled();
  });
});
