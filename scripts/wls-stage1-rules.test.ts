import { describe, expect, it } from "vitest";
import { runStage1RuleChecks } from "./test-wls-stage1-rules";
import { coreRules, coreRejections, pythonRules, pythonRejections, strictImportRules } from "./wls-stage1-rule-specimens.mjs";

describe("Stage 1 grammar rules and prospective strict admission supplement", () => {
  it("matches hand-derived grammar outputs, rejection phases, replay and strict admission boundaries", () => {
    const { passed } = runStage1RuleChecks();
    const expected = 2 * (coreRules.length + coreRejections.length) + pythonRules.length + pythonRejections.length +
      strictImportRules("WLS-CORE/1").length + strictImportRules("WLS-CORE-LAUNCH/2").length + 16;
    expect(passed).toHaveLength(expected);
    expect(new Set(passed).size).toBe(passed.length);
  });
});
