import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import LearnPage from "../pages/learn";
import CollectionWorkspace from "../components/collection-workspace";
import { trackCollectionStage } from "@/lib/analytics";

vi.mock("@/hooks/use-page-meta", () => ({ usePageMeta: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const track = vi.fn();
const metadata = { profile: "WLS-COLLECTION/1", example: "add" };
const privateValue = "private-bc1q-address@example.invalid";

function click(id: string) {
  fireEvent.click(screen.getByTestId(id));
}
function edit(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}
function stage(stage: "compile" | "execute", outcome: "success" | "failure", example = "add") {
  return ["collection_stage_result", { ...metadata, example, stage, outcome }];
}

beforeEach(() => {
  track.mockReset();
  window.umami = { track };
});
afterEach(() => {
  cleanup();
  delete window.umami;
  vi.unstubAllGlobals();
});

describe("privacy-safe collection analytics", () => {
  it("reports explicit entry into the collection profile, not initial render or exit", () => {
    render(<LearnPage />);
    expect(track).not.toHaveBeenCalled();
    edit("workspace-profile", "WLS-COLLECTION/1");
    expect(track.mock.calls).toEqual([
      ["collection_profile_selected", { profile: "WLS-COLLECTION/1" }],
    ]);
    edit("workspace-profile", "source-pipeline");
    expect(track).toHaveBeenCalledTimes(1);
    edit("workspace-profile", "WLS-COLLECTION/1");
    expect(track).toHaveBeenCalledTimes(2);
  });

  it.each(["add", "remove", "count", "at"])("reports %s success with only fixed metadata", example => {
    const fetch = vi.fn(() => { throw new Error("Computation must stay local"); });
    vi.stubGlobal("fetch", fetch);
    render(<CollectionWorkspace />);
    fireEvent.change(screen.getByLabelText("Load collection example"), { target: { value: example } });
    expect(track).not.toHaveBeenCalled();
    edit("collection-inputs", JSON.stringify({ items: [privateValue, "b"], value: "c", index: 0 }));
    click("collection-compile");
    expect(track.mock.calls).toEqual([stage("compile", "success", example)]);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
    track.mockClear();
    click("collection-execute");
    expect(track.mock.calls).toEqual([
      stage("compile", "success", example),
      stage("execute", "success", example),
    ]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(track.mock.calls)).not.toContain(privateValue);
  });

  it("never sends edited source, inputs, returned values, traces or error messages", () => {
    render(<CollectionWorkspace />);
    const source = `WLS-COLLECTION/1\nCONST ["secret","${privateValue}"]\nRETURN ["secret"]`;
    edit("collection-source", source);
    edit("collection-inputs", JSON.stringify({ privateInput: privateValue }));
    expect(track).not.toHaveBeenCalled();
    click("collection-run-all");
    expect(screen.getByTestId("collection-output")).toHaveTextContent(privateValue);
    expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("CONST");
    expect(track.mock.calls).toEqual([stage("compile", "success"), stage("execute", "success")]);
    track.mockClear();
    edit("collection-source", `WLS-COLLECTION/1\n${privateValue} []`);
    click("collection-compile");
    expect(screen.getByRole("alert")).toHaveTextContent("Unknown collection instruction at line 2.");
    expect(track.mock.calls).toEqual([stage("compile", "failure")]);
  });

  it.each([
    ["collection-compile", "foreign source", "{}", [stage("compile", "failure")]],
    ["collection-run-all", "foreign source", "{}", [stage("compile", "failure"), stage("execute", "failure")]],
    ["collection-execute", null, "{", [stage("execute", "failure")]],
    ["collection-run-all", 'WLS-COLLECTION/1\n:loop\nJUMP ["loop"]\nRETURN ["items"]', "{}", [
      stage("compile", "success"), stage("execute", "failure"),
    ]],
  ])("reports only attempted outcomes for %s with invalid source or inputs", (button, source, inputs, expected) => {
    render(<CollectionWorkspace />);
    if (source !== null) edit("collection-source", source);
    edit("collection-inputs", inputs);
    click(button);
    expect(track.mock.calls).toEqual(expected);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it.each(["unknown", privateValue, "__proto__", "constructor", "toString"])(
    "reduces non-allowlisted identifier %s to custom", example => {
      trackCollectionStage("compile", "success", example);
      expect(track.mock.calls).toEqual([stage("compile", "success", "custom")]);
    },
  );

  it.each(["absent", "throwing", "rejecting"] as const)(
    "keeps profile selection, compilation and computation working with a %s tracker", async mode => {
      if (mode === "absent") delete window.umami;
      if (mode === "throwing") track.mockImplementation(() => { throw new Error("offline"); });
      if (mode === "rejecting") track.mockImplementation(() => Promise.reject(new Error("offline")));
      render(<LearnPage />);
      edit("workspace-profile", "WLS-COLLECTION/1");
      edit("collection-inputs", '{"items":["a"],"value":"b"}');
      click("collection-compile");
      expect(screen.getByRole("region", { name: "Compiled instructions" })).toHaveTextContent("RETURN");
      for (const button of ["collection-execute", "collection-run-all"]) {
        click(button);
        expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual(["a", "b"]);
        expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("RETURN");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      }
      edit("collection-inputs", "{");
      click("collection-run-all");
      expect(screen.getByRole("alert")).toHaveTextContent("valid JSON");
      expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
      await Promise.resolve();
    },
  );
});
