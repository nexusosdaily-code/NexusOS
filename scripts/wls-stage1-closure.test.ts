import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe,it,expect } from "vitest";
import { validateStage1Acceptance,currentStage1Acceptance,acceptancePaths } from "./wls-stage1-acceptance.mjs";
const read=(path: string)=>readFileSync(path,"utf8");
const sha=(text: string)=>createHash("sha256").update(text).digest("hex");
const digest=(record: unknown)=>sha(JSON.stringify(record,null,2)+"\n");
function synthetic() {
  return {schema:"WLS_STAGE1_ACCEPTANCE/1",revision:"synthetic-control",state:"accepted",
    ownerDecision:{status:"founder-accepted",date:"2026-11-29"},
    profiles:["WLS-CORE/1","WLS-CORE-LAUNCH/2","WLS-PY/1"],grammarAndBoundaryCoverage:"complete",
    baselineDigest:sha(read("shared/wls-stage1-conformance.json")),
    sources:{"shared/wls-core-runtime.ts":sha(read("shared/wls-core-runtime.ts"))},
    evidence:{supplementaryAssertionsPerEngine:454},independence:"Synthetic unit control, not approval."};
}
describe("Separately pinned Stage 1 closure, without rebaselining old proofs",()=>{
  it("validates a synthetic fixture only with its explicitly supplied test pin",()=>{
    const fixture=synthetic();
    expect(validateStage1Acceptance(fixture,read,digest(fixture)).state).toBe("accepted");
    expect(()=>validateStage1Acceptance(fixture)).toThrow(/unapproved|stale/);
  });
  it.each(["state","schema","owner","date","scope","coverage","baseline","source","traversal","empty-sources","extra-field"])(
    "rejects changed %s even if it still displays accepted",kind=>{
      const fixture=synthetic(),pin=digest(fixture);
      if(kind==="state")fixture.state="ready";
      if(kind==="schema")fixture.schema="WLS_STAGE1_ACCEPTANCE/2";
      if(kind==="owner")fixture.ownerDecision.status="looks approved";
      if(kind==="date")fixture.ownerDecision.date="2026-11-30";
      if(kind==="scope")fixture.profiles.push("WLS-PY-MODULE/1");
      if(kind==="coverage")fixture.grammarAndBoundaryCoverage="partial";
      if(kind==="baseline")fixture.baselineDigest="0".repeat(64);
      if(kind==="source")fixture.sources["shared/wls-core-runtime.ts"]="0".repeat(64);
      if(kind==="traversal")Object.assign(fixture.sources,{"shared/../private":"0".repeat(64)});
      if(kind==="empty-sources")fixture.sources={} as typeof fixture.sources;
      if(kind==="extra-field")Object.assign(fixture,{financialAuthority:true});
      expect(()=>validateStage1Acceptance(fixture,read,pin)).toThrow(/unapproved|stale/);
    },
  );
  it("rejects source drift even with unchanged approved record bytes",()=>{
    const fixture=synthetic();
    expect(()=>validateStage1Acceptance(fixture,path=>read(path)+(path==="shared/wls-core-runtime.ts"?"\n// drift":""),digest(fixture))).toThrow(/stale/);
  });
  it("does not accept a copied status or missing/divergent public record",()=>{
    expect(()=>currentStage1Acceptance(()=>JSON.stringify({state:"accepted"}))).toThrow();
    expect(()=>currentStage1Acceptance(path=>path===acceptancePaths[0]?"{}":"{}\n")).toThrow(/copy drift/);
  });
});
