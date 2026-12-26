import { readFileSync } from "node:fs";
import { describe,it,expect } from "vitest";
import { assessStage1Candidate,languageSuites } from "./test-wls-stage1-acceptance.mjs";
import { expectedRuleIds,ruleSourceFiles } from "./test-browser-wls-stage1-rules.mjs";
import { boundaryRules } from "./wls-stage1-boundary-specimens.mjs";
import { sha256 } from "./wls-stage1-manifest.mjs";
const read=(p: string)=>readFileSync(p,"utf8");
function fixture() {
  const manifest=JSON.parse(read("shared/wls-stage1-conformance.json"));
  const digest=sha256(read("shared/wls-stage1-conformance.json"));
  const ids=[...expectedRuleIds(),...boundaryRules().map(r=>r.id)];
  const frame={status:"passed",runId:"synthetic-control-not-native-evidence",
    startedAt:"2026-11-28T00:00:00Z",finishedAt:"2026-11-28T00:01:00Z"};
  return {
    reference:{...frame,phase:"complete",manifestDigest:digest,results:["chromium","firefox","webkit"].map(engine=>({
      engine,version:"synthetic-control",status:"passed",positive:manifest.positive.length,negative:manifest.negative.length,
    }))},
    supplement:{...frame,baselineDigest:digest,sources:Object.fromEntries(ruleSourceFiles.map(p=>[p,sha256(read(p))])),
      results:["chromium","firefox","webkit"].map(engine=>({engine,version:"synthetic-control",status:"passed",checks:ids.length,ruleIds:[...ids]}))},
    tests:{success:true,numFailedTests:0,numFailedTestSuites:0,numPendingTests:0,
      testResults:languageSuites.map(path=>({name:"/synthetic-control/"+path,status:"passed",assertionResults:[{status:"passed"}]}))},
  };
}
describe("Stage 1 acceptance evidence controls, not native conformance",()=>{
  it("recognizes complete matching reference checks without granting owner acceptance or Stage 2 authority",()=>{
    const result=assessStage1Candidate(fixture());
    expect(result.status).toBe("reference-checks-passed");
    expect(result.acceptance).toContain("never changes Stage 2");
  });
  it.each(["missing-engine","duplicate-engine","failed","unavailable","wrong-count","wrong-id","missing-id","stale","wrong-phase","source-drift","missing-source","failed-tests","skipped-tests","missing-suite"])(
    "keeps %s evidence blocked",kind=>{
      const f=fixture();
      if(kind==="missing-engine")f.supplement.results.pop();
      if(kind==="duplicate-engine")f.supplement.results[1].engine="chromium";
      if(kind==="failed" || kind==="unavailable")f.supplement.status=kind;
      if(kind==="wrong-count")f.supplement.results[0].checks--;
      if(kind==="wrong-id")f.supplement.results[0].ruleIds[0]="wrong";
      if(kind==="missing-id")f.supplement.results[0].ruleIds.pop();
      if(kind==="stale")f.reference.manifestDigest="0".repeat(64);
      if(kind==="wrong-phase")f.reference.phase="preflight";
      if(kind==="source-drift")f.supplement.sources[ruleSourceFiles[0]]="0".repeat(64);
      if(kind==="missing-source")delete f.supplement.sources[ruleSourceFiles[0]];
      if(kind==="failed-tests")f.tests.numFailedTests=1;
      if(kind==="skipped-tests")f.tests.numPendingTests=1;
      if(kind==="missing-suite")f.tests.testResults.pop();
      expect(assessStage1Candidate(f).status).toBe("blocked");
    },
  );
});
