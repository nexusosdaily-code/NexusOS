import { readFileSync } from "node:fs";
import { describe,it,expect } from "vitest";
import { coreRules,coreRejections,pythonRules,pythonRejections } from "./wls-stage1-rule-specimens.mjs";
import { exactCoreRules,exactPythonRules,exactCoreProgram,exactPythonProgram } from "./wls-stage1-exact-rule-specimens.mjs";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";
import { checkManifest } from "./wls-stage1-manifest.mjs";
import { ruleRequestAllowed } from "./test-browser-wls-stage1-rules.mjs";

describe("Stage 1 coverage and acceptance prerequisites",()=>{
  it("requires an exact independent byte/cycle assertion for every positive supplemental rule, with no orphan assertions",()=>{
    expect(Object.keys(exactCoreRules).sort()).toEqual(coreRules.map(r=>r[0]).sort());
    expect(Object.keys(exactPythonRules).sort()).toEqual(pythonRules.map(r=>r[0]).sort());
    for(const [id] of coreRules)
      for(const profile of ["WLS-CORE/1","WLS-CORE-LAUNCH/2"]) {
        const expected=exactCoreProgram(id,profile);
        expect(JSON.parse(expected.program).profile).toBe(profile);
        expect(expected.cycles).toBeGreaterThan(0);
        expect(expected.cycles).toBeLessThanOrEqual(2048);
      }
    for(const [id] of pythonRules) expect(exactPythonProgram(id).cycles).toBeGreaterThan(0);
  });
  it("keeps independently authored specimen files independent of implementation imports and observed-output capture",()=>{
    for(const path of ["scripts/wls-stage1-exact-rule-specimens.mjs","scripts/wls-stage1-rule-specimens.mjs","scripts/wls-stage1-boundary-specimens.mjs"]) {
      const source=readFileSync(path,"utf8").replace(/\/\/[^\n]*/g,"");
      // Fixture strings intentionally include rejected source such as
      // "import os". Only module imports are dependencies of this file.
      expect(source).not.toMatch(/^\s*import(?:\s|[({])|^\s*(?:const|let|var)\s+.*\brequire\s*\(|prepareBuild\s*\(|executePortableBuild\s*\(|runStage1/m);
    }
    expect(()=>checkManifest()).not.toThrow();
  });
  it("retains unique explicit positive/rejection assertions and named coverage requirements",()=>{
    for(const rows of [coreRules,coreRejections,pythonRules,pythonRejections])
      expect(new Set(rows.map(r=>r[0])).size).toBe(rows.length);
    const matrix=readFileSync("docs/wls-stage1-coverage.md","utf8");
    for(const requirement of ["Core grammar","Python entry","Import and resource","Source/import differences","Acceptance discipline"])
      expect(matrix).toContain(requirement);
    const rules=boundaryRules();
    expect(new Set(rules.map(r=>r.id)).size).toBe(rules.length);
    for(const profile of ["WLS-CORE/1","WLS-CORE-LAUNCH/2"]) {
      for(const family of ["value-nodes","value-members","value-depth","checked-value-text","import-instructions","import-depth","import-bytes","source-expression-depth","call-depth"])
        expect(rules.filter(r=>r.id.startsWith(`${profile}:${family}-`))).toHaveLength(3);
    }
    for(const family of ["python-source","python-assembly","python-output","python-import-parameters","python-stack-and-arguments","extended-tokens"])
      expect(rules.filter(r=>r.id.startsWith(`${family}-`))).toHaveLength(3);
  });
  it("does not widen the native fixture's HTTP or mutation access when adding supplementary vectors",()=>{
    const origin="http://127.0.0.1:1234";
    for(const file of ["test-wls-stage1-rules.ts","wls-stage1-rule-specimens.mjs","wls-stage1-exact-rule-specimens.mjs",
      "test-wls-stage1-boundaries.ts","wls-stage1-boundary-specimens.mjs"])
      expect(ruleRequestAllowed(`${origin}/scripts/${file}`,"GET",origin)).toBe(true);
    for(const file of ["/api","/api/wallet","/.env","/scripts/wls-stage1-coverage.test.ts","/scripts/../../api","/shared/private.json"])
      expect(ruleRequestAllowed(origin+file,"GET",origin)).toBe(false);
    expect(ruleRequestAllowed(origin+"/__stage1_rules","POST",origin)).toBe(false);
    expect(ruleRequestAllowed("https://example.invalid/__stage1_rules","GET",origin)).toBe(false);
  });
});
