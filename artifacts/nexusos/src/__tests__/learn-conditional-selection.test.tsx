import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CollectionWorkspace from "../components/collection-workspace";
import { MAP_PROFILE } from "@shared/wls-map-vm";
import { getCollectionProgramSource } from "@shared/wls-library";
import conditionalSuite from "../../../../scripts/fixtures/wls-map-set-v0-8-smoke.json";
import selectionSuite from "../../../../scripts/fixtures/wls-map-set-v0-9-smoke.json";

const operations = [
  "map.getOrDefault", "map.setIfAbsent", "map.replaceIfPresent",
  "map.take", "map.drop", "set.take", "set.drop",
];
const cases = [...conditionalSuite.cases, ...selectionSuite.cases]
  .filter(example => operations.includes(example.program) && example.name !== "Conditional map operation is retained");

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.umami; });

function open() { render(<CollectionWorkspace profile={MAP_PROFILE} />); }
function load(program: string) {
  fireEvent.change(screen.getByLabelText("Load map example"), { target: { value: program } });
}
function edit(inputs: unknown) {
  fireEvent.change(screen.getByLabelText("Map JSON inputs"), { target: { value: JSON.stringify(inputs) } });
}
function run() { fireEvent.click(screen.getByRole("button", { name: "Execute" })); }
function output() { return JSON.parse(screen.getByTestId("collection-output").textContent!); }
function cleared() {
  expect(screen.getByTestId("collection-output")).toHaveTextContent("—");
  expect(screen.getByRole("region", { name: "Compiled instructions" })).toHaveTextContent("No compiled program yet.");
  expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("No visits recorded.");
}

describe("conditional Map and ordered selection learning examples", () => {
  it.each(cases)("selects and runs $program: $name", example => {
    open();
    const option = screen.getByRole("option", { name: `${example.program} · ${example.name}` }) as HTMLOptionElement;
    load(option.value);
    expect(screen.getByLabelText("Map source")).toHaveValue(getCollectionProgramSource(example.program));
    expect(JSON.parse((screen.getByLabelText("Map JSON inputs") as HTMLTextAreaElement).value)).toEqual(example.inputs);
    const expected = screen.getByTestId("native-expected");
    if ("error" in example.expect) {
      expect(expected).toHaveTextContent("Execution error expected");
      run();
      expect(screen.getByRole("alert")).toHaveTextContent("Execution stopped");
      cleared();
    } else {
      expect(JSON.parse(expected.textContent!)).toEqual(example.expect.value);
      run();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(output()).toEqual(example.expect.value);
      expect(screen.getByRole("region", { name: "Compiled instructions" })).not.toHaveTextContent("No compiled program yet.");
      expect(screen.getByRole("region", { name: "Visited trace" })).toHaveTextContent("RETURN");
    }
  });

  it.each(operations)("rejects edited invalid arguments for %s and recovers without stale results", program => {
    open(); load(program); run();
    const original = JSON.parse((screen.getByLabelText("Map JSON inputs") as HTMLTextAreaElement).value);
    const fixture = screen.getByTestId("native-expected").textContent;
    const argument = program === "map.getOrDefault" ? "fallback" : program.includes("If") ? "value" : "count";
    for (const invalid of [false, null, {}, undefined]) {
      edit({ ...original, [argument]: invalid });
      cleared();
      run();
      expect(screen.getByRole("alert")).toHaveTextContent("Execution stopped");
      cleared();
      expect(screen.getByTestId("native-expected").textContent).toBe(fixture);
      edit(original);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      run();
      expect(output()).toEqual(JSON.parse(fixture!));
    }
  });

  it.each(["map.take", "map.drop", "set.take", "set.drop"])(
    "keeps order and payload semantics for edited %s counts", program => {
      open(); load(program);
      const entries = [["b", "two"], ["a", "one"], ["c", "three"]];
      const operand = program.startsWith("map.") ? "map" : "set";
      for (const count of [-9007199254740991, -1, 0, 1, 3, 9007199254740991]) {
        edit({ [operand]: { entries }, count }); run();
        const clamped = Math.min(entries.length, Math.max(0, count));
        const selected = program.endsWith("take") ? entries.slice(0, clamped) : entries.slice(clamped);
        expect(output()).toEqual({ entries: selected.map(([key, value]) => [key, operand === "set" ? "" : value]) });
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      }
      for (const count of [0.5, 9007199254740992, "1"]) {
        edit({ [operand]: { entries: [] }, count }); run();
        expect(screen.getByRole("alert")).toBeInTheDocument();
        cleared();
      }
      edit({ [operand]: { entries: [["a", false]] }, count: 0 }); run();
      expect(screen.getByRole("alert")).toBeInTheDocument();
      cleared();
    },
  );

  it("retains older examples, documents contracts and stays browser-local", () => {
    const fetch = vi.fn(() => { throw new Error("Network forbidden"); });
    const track = vi.fn();
    vi.stubGlobal("fetch", fetch);
    window.umami = { track };
    open();
    expect(screen.getByText(/negatives clamp to zero and oversize counts clamp to the operand size/)).toBeInTheDocument();
    expect(screen.getByText(/even when an argument is unused/)).toBeInTheDocument();
    for (const program of ["set", "missing", "set.fromMap", ...operations]) {
      load(program); run();
      load("map.take");
      cleared();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Compare with my expected JSON")).not.toBeChecked();
    }
    expect(screen.getByText(/not verification of edited source or inputs/)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });
});
