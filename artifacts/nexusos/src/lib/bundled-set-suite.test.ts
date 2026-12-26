import { afterEach, describe, expect, it, vi } from "vitest";
import * as mapVM from "@shared/wls-map-vm";
import * as library from "@shared/wls-library";
import { CollectionVMError } from "@shared/wls-collection-vm";
import { runBundledSetSuite } from "./bundled-set-suite";
import suite from "../../../../scripts/fixtures/wls-set-v0-5-smoke.json";

afterEach(() => vi.restoreAllMocks());

describe("bundled Set suite", () => {
  it("runs every fixture in order, including map compatibility and expected failures", () => {
    const results = runBundledSetSuite();
    expect(results).toHaveLength(suite.cases.length);
    expect(results.map(result => result.name)).toEqual(suite.cases.map(test => test.name));
    expect(results.every(result => result.passed)).toBe(true);
    for (const result of results) {
      if (result.expected.error) {
        expect(result.actual.error).toBeTruthy();
      } else {
        expect(result.actual.value).toEqual(result.expected.value);
      }
    }
    expect(results.filter(result => result.actual.error)).toHaveLength(2);
    expect(results.find(result => result.program === "map.get")?.actual.value).toBe("unchanged");
    expect(runBundledSetSuite()).toEqual(results);
  });

  it("reports mismatched values and missing expected failures without stopping later cases", () => {
    const realExecute = mapVM.executeMap;
    vi.spyOn(mapVM, "executeMap").mockImplementation((source, inputs) => ({
      ...realExecute(library.getCollectionProgramSource("set.empty"), {}),
      value: "wrong",
    }));
    const results = runBundledSetSuite();
    expect(results).toHaveLength(suite.cases.length);
    expect(results.every(result => !result.passed)).toBe(true);
    expect(results.every(result => result.actual.value === "wrong")).toBe(true);
  });

  it("records unexpected VM errors but does not treat host faults as expected rejections", () => {
    vi.spyOn(mapVM, "executeMap").mockImplementation(() => { throw new CollectionVMError("test rejection"); });
    const results = runBundledSetSuite();
    expect(results.filter(result => result.passed)).toHaveLength(2);
    expect(results[0].actual.error).toBe("test rejection");
    vi.mocked(mapVM.executeMap).mockImplementation(() => { throw new Error("host fault"); });
    expect(runBundledSetSuite).toThrow("host fault");
  });

  it("preflights canonical sources before executing any cases", () => {
    const execute = vi.spyOn(mapVM, "executeMap");
    const realSource = library.getCollectionProgramSource;
    vi.spyOn(library, "getCollectionProgramSource").mockImplementation(id =>
      id === "set.at" ? "broken source" : realSource(id));
    expect(runBundledSetSuite).toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
});
