import { describe,it,expect } from "vitest";
import { runStage1BoundaryChecks } from "./test-wls-stage1-boundaries";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";
describe("Stage 1 independent resource and malformed-import boundaries",()=>{
  // CPU-bound: runs every boundary specimen; 5 s is too short under the full parallel suite.
  it("admits and rejects every independently specified boundary in order",{timeout:60_000},()=>{
    const expected=boundaryRules().map(r=>r.id);
    expect(new Set(expected).size).toBe(expected.length);
    expect(runStage1BoundaryChecks().passed).toEqual(expected);
  },30_000);
});
