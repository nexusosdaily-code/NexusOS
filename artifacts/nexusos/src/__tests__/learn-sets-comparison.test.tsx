import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CollectionWorkspace from "../components/collection-workspace";
import { COLLECTION_PROFILE } from "@shared/wls-collection-vm";
import { MAP_PROFILE } from "@shared/wls-map-vm";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.umami; });

const projected = { entries: [["b", ""], ["a", ""]] };
function open() {
  const view = render(<CollectionWorkspace profile={MAP_PROFILE} startWithSets />);
  editMapInputs();
  return view;
}
function editMapInputs() {
  fireEvent.change(screen.getByLabelText("Map JSON inputs"), {
    target: { value: '{"map":{"entries":[["b","payload"],["a","payload"]]}}' },
  });
}
function optIn() { fireEvent.click(screen.getByLabelText("Compare with my expected JSON")); }
function expectJson(value: string) {
  fireEvent.change(screen.getByLabelText("My expected JSON"), { target: { value } });
}
function compare() { fireEvent.click(screen.getByRole("button", { name: "Execute and compare" })); }
function outcome(value: string) {
  expect(screen.getByRole("status")).toHaveAttribute("data-outcome", value);
}
function editSource(value: unknown) {
  fireEvent.change(screen.getByLabelText("Map source"), {
    target: { value: "WLS-MAP/1\nRETURN [\"result\"]" },
  });
  fireEvent.change(screen.getByLabelText("Map JSON inputs"), {
    target: { value: JSON.stringify({ result: value }) },
  });
}

describe("learner-supplied Set JSON comparison", () => {
  it("requires explicit opt-in and keyboard activation without replacing fixture expectations", async () => {
    const user = userEvent.setup();
    const fetch = vi.fn(() => { throw new Error("Offline"); });
    const track = vi.fn();
    vi.stubGlobal("fetch", fetch);
    window.umami = { track };
    open();
    const fixture = screen.getByTestId("set-expected").textContent;
    expect(screen.queryByLabelText("My expected JSON")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Execute" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    screen.getByLabelText("Compare with my expected JSON").focus();
    await user.keyboard(" ");
    expect(screen.getByLabelText("My expected JSON")).toHaveValue("");
    expect(screen.getByLabelText("My expected JSON")).toHaveAttribute("maxlength", "16384");
    expect(screen.getByRole("region", { name: "Learner JSON comparison" })).toHaveTextContent(
      "not source authentication or a verified package lock",
    );
    // Edits differ from the bundled fixture and are compared only to this value.
    fireEvent.change(screen.getByLabelText("Map JSON inputs"), {
      target: { value: '{"map":{"entries":[["edited","payload"]]}}' },
    });
    expectJson('{"entries":[["edited",""]]}');
    screen.getByRole("button", { name: "Execute and compare" }).focus();
    await user.keyboard("{Enter}");
    outcome("match");
    expect(screen.getByRole("status")).toHaveTextContent("Equal:");
    expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual({ entries: [["edited", ""]] });
    expect(screen.getByTestId("set-expected").textContent).toBe(fixture);
    expect(fetch).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  it("reports mismatches without treating a successful execution as an error", () => {
    open(); optIn();
    expectJson('{"entries":[["a",""],["b",""]]}'); compare();
    outcome("mismatch");
    expect(screen.getByRole("status")).toHaveTextContent("Mismatch:");
    expect(JSON.parse(screen.getByTestId("collection-output").textContent!)).toEqual(projected);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expectJson(JSON.stringify(projected)); compare(); outcome("match");
  });

  it.each(["", "{", "undefined", "NaN", '{"entries":[],}', " ".repeat(16385)])(
    "rejects invalid or oversized expected JSON before execution (%#)", expected => {
      open(); optIn();
      expectJson(JSON.stringify(projected)); compare(); outcome("match");
      expectJson(expected);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      compare(); outcome("invalid");
      expect(screen.getByRole("status")).toHaveTextContent("Invalid expected JSON:");
      expect(screen.getByRole("status")).toHaveTextContent("Program not executed.");
      expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
      expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("No visits recorded.");
      expect(screen.getByRole("region", { name: "Compiled instructions" })).toHaveTextContent("No compiled program yet.");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it.each([
    ["inputs", "{", "valid JSON"],
    ["inputs", '{"map":{"entries":[["a",""],["a",""]]}}', "Duplicate map input key"],
    ["source", 'WLS-MAP/1\nIMPORT ["network"]\nRETURN ["x"]', "Unknown map instruction"],
    ["source", 'WLS-MAP/1\n:loop\nJUMP ["loop"]\nRETURN ["x"]', "Map cycle limit"],
  ])("distinguishes execution failure for edited %s (%#)", (field, value, message) => {
    open(); optIn(); expectJson(JSON.stringify(projected)); compare(); outcome("match");
    fireEvent.change(screen.getByLabelText(field === "inputs" ? "Map JSON inputs" : "Map source"), { target: { value } });
    compare(); outcome("execution-error");
    expect(screen.getByRole("status")).toHaveTextContent("no returned JSON value to compare");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  });

  it.each([
    [true, "null", "mismatch"],
    [false, "false", "match"],
    [false, "0", "mismatch"],
    [0, '"0"', "mismatch"],
    ["", '""', "match"],
    [0, "0", "match"],
    [{ entries: [] }, "{}", "mismatch"],
    [{ entries: [] }, '{"entries":[],"extra":null}', "mismatch"],
    [{ entries: [["a", ""]] }, '{"entries":[["a","different"]]}', "mismatch"],
    [{ entries: [["a", ""]] }, '{"entries":[["a",""]],"__proto__":{}}', "mismatch"],
  ])("compares JSON values without truthiness or type coercion (%#)", (actual, expected, result) => {
    open(); optIn(); editSource(actual); expectJson(expected); compare(); outcome(result);
  });

  it("ignores formatting while preserving collection array order and rejecting extra properties", () => {
    const view = render(<CollectionWorkspace profile={COLLECTION_PROFILE} />);
    optIn(); expectJson('["design@wavelength.dev","ops@wavelength.dev","research@wavelength.dev"]');
    compare(); outcome("mismatch");
    view.rerender(<CollectionWorkspace profile={MAP_PROFILE} startWithSets />);
    editMapInputs();
    optIn();
    expectJson('{"ignored":0,"entries":[["b",""],["a",""]]}');
    compare(); outcome("mismatch");
    expectJson(' { "entries" : [ [ "b", "" ], [ "a", "" ] ] } ');
    compare(); outcome("match");
  });

  it("accepts the exact expected-text bound and safely rejects deeply nested mismatches", () => {
    open(); optIn(); editSource(false);
    expectJson("false" + " ".repeat(16384 - 5)); compare(); outcome("match");
    expectJson("[".repeat(8000) + "0" + "]".repeat(8000)); compare(); outcome("mismatch");
  });

  it("clears stale comparisons on edits, compile, ordinary execution, opt-out, load and profile changes", () => {
    const view = open(); optIn(); expectJson(JSON.stringify(projected));
    for (const action of [
      () => expectJson(JSON.stringify(projected, null, 2)),
      () => fireEvent.change(screen.getByLabelText("Map source"), { target: { value: (screen.getByLabelText("Map source") as HTMLTextAreaElement).value + "\n" } }),
      () => fireEvent.change(screen.getByLabelText("Map JSON inputs"), { target: { value: '{"map":{"entries":[["b",""],["a",""]]}}' } }),
      () => fireEvent.click(screen.getByRole("button", { name: "Compile" })),
      () => fireEvent.click(screen.getByRole("button", { name: "Execute" })),
      () => fireEvent.click(screen.getByRole("button", { name: "Run all" })),
    ]) {
      compare(); outcome("match"); action();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    }
    compare(); optIn();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("My expected JSON")).not.toBeInTheDocument();
    optIn(); compare(); outcome("match");
    fireEvent.change(screen.getByLabelText("Load map example"), { target: { value: "set.union" } });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Compare with my expected JSON")).not.toBeChecked();
    optIn(); expect(screen.getByLabelText("My expected JSON")).toHaveValue("");
    expectJson("{}"); compare();
    view.rerender(<CollectionWorkspace profile={MAP_PROFILE} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Compare with my expected JSON")).not.toBeChecked();
    optIn(); expectJson("{}"); compare();
    view.rerender(<CollectionWorkspace profile={COLLECTION_PROFILE} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Compare with my expected JSON")).not.toBeChecked();
  });
});
