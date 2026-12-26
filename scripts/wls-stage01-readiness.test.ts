import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import inventory from "../shared/wls-capability-inventory.json";
import census from "../shared/wls-capability-census.json";
import manifest from "../shared/wls-stage1-conformance.json";
import deviceBaseline from "../shared/wls-device-resource-baseline.json";
import { assessStage01, opcodeCoverage, deviceBaselineApproval } from "./wls-stage01-readiness.mjs";

const digest = createHash("sha256").update(JSON.stringify(manifest,null,2)+"\n").digest("hex");
const native = () => ({
  status:"passed",phase:"complete",manifestDigest:digest,
  startedAt:"2026-11-27T16:00:00Z",finishedAt:"2026-11-27T16:01:00Z",
  results:["chromium","firefox","webkit"].map(engine=>({
    engine,status:"passed",version:"synthetic-control",positive:manifest.positive.length,negative:manifest.negative.length,
  })),
});
// Baseline controls deliberately omit the separate owner-accepted closure.
// They must remain blocked even after the real workspace has accepted it.
const withoutAcceptance = () => { throw Error("No acceptance in this control"); };
const assess = (nativeEvidence: unknown = native()) => assessStage01({inventory,census,manifest,nativeEvidence,deviceBaseline,readSource:withoutAcceptance});

describe("Stage 0–1 acceptance gate",()=>{
  it("does not mistake a passing baseline for permission to start Stage 2",()=>{
    const result=assess();
    expect(result.stage2MayBegin).toBe(false);
    expect(result.inventory.pendingSemanticReviews).toBe(0);
    expect(result.inventory.sourceBoundaryReviews).toBe(census.registrations.length);
    expect(result.inventory.stage0ScopeAcceptance).toBe("founder-approved");
    expect(result.nativeReference.status).toBe("matched-current-manifest");
    expect(result.deviceResourceBaseline.approvalStatus).toBe("founder-approved");
    expect(result.deviceResourceBaseline.runtimeAuthorityChanged).toBe(false);
    expect(result.deviceResourceBaseline.physicalDeviceCoverageExtended).toBe(false);
    expect(result.blockers.map(b=>b.id)).toEqual(expect.arrayContaining([
      "stage1-full-acceptance",
    ]));
    expect(result.blockers.some(b=>b.id==="stage0-acceptance")).toBe(false);
  });
  it("accounts for every declared core and Python opcode without calling that full grammar coverage",()=>{
    const rows=opcodeCoverage(manifest);
    expect(rows).toHaveLength(3);
    for(const row of rows){expect(row.missing).toEqual([]);expect(row.meaning).toContain("not proof");}
  });
  it.each(["missing","failed","stale","duplicate","incomplete","wrong-count","wrong-phase"])("rejects %s native evidence",kind=>{
    const evidence=native();
    if(kind==="missing")expect(assess(null).nativeReference.status).toBe("missing-or-not-current");
    else {
      if(kind==="failed")evidence.results[1].status="failed";
      if(kind==="stale")evidence.manifestDigest="a".repeat(64);
      if(kind==="duplicate")evidence.results[1].engine="chromium";
      if(kind==="incomplete")evidence.results.pop();
      if(kind==="wrong-count")evidence.results[0].positive--;
      if(kind==="wrong-phase")evidence.phase="preflight";
      const result=assess(evidence);
      expect(result.nativeReference.status).toBe("missing-or-not-current");
      expect(result.blockers.some(b=>b.id==="stage1-native-evidence")).toBe(true);
    }
  });
  it("reports removed expectations rather than normalising missing coverage away",()=>{
    const changed=structuredClone(manifest);
    changed.positive=changed.positive.filter(v=>!v.id.startsWith("py-function-return"));
    const python=opcodeCoverage(changed).find(r=>r.profile==="WLS-PY/1");
    expect(python?.missing).toContain("FUNC");
    expect(python?.missing).toContain("END");
    expect(python?.missing).toContain("RETURN");
  });
  it.each(["Complete", "Accepted", "Unrecognised revision", ""])("does not infer full acceptance from status %j",status=>{
    const changed={...manifest,status};
    const result=assessStage01({inventory,census,manifest:changed,nativeEvidence:null,deviceBaseline,readSource:withoutAcceptance});
    expect(result.blockers.some(b=>b.id==="stage1-full-acceptance")).toBe(true);
    expect(result.stage2MayBegin).toBe(false);
  });
  it.each(["missing","null","unknown-version","renamed-approval","changed-budget","changed-authority","extra-field"])("rejects %s baseline approval",kind=>{
    let changed: typeof deviceBaseline | null | undefined = structuredClone(deviceBaseline);
    if(kind==="missing")changed=undefined;
    else if(kind==="null")changed=null;
    else if(kind==="unknown-version")changed!.revision="2.0";
    else if(kind==="renamed-approval")changed!.approval.status="looks approved";
    else if(kind==="changed-budget")changed!.sourceLaunchLimits["WLS-CORE/1"].cycles++;
    else if(kind==="changed-authority")changed!.authorityPolicy="Release funds";
    else Object.assign(changed!,{newApproval:"accepted"});
    const result=assessStage01({inventory,census,manifest,nativeEvidence:native(),deviceBaseline:changed,readSource:withoutAcceptance});
    expect(result.deviceResourceBaseline.approvalStatus).toBe("unapproved-or-changed");
    expect(result.blockers.some(b=>b.id==="stage0-device-resource-baseline")).toBe(true);
    expect(result.stage2MayBegin).toBe(false);
  });
  it("retains the approved source-launch bounds without claiming physical tiers",()=>{
    expect(deviceBaselineApproval(deviceBaseline).approvedOn).toBe("2026-11-28");
    for(const [profile,limits] of Object.entries(deviceBaseline.sourceLaunchLimits)){
      expect(limits.sourceUtf8Bytes).toBe(profile==="WLS-CORE-LAUNCH/2"?131072:65536);
      expect(limits.sourceCodeUnits).toBe(limits.sourceUtf8Bytes);
      expect(limits.instructions).toBe(2048);
      expect(limits.cycles).toBe(2048);
      expect(limits.callDepth).toBe(32);
    }
    expect(deviceBaseline.deviceEvidencePolicy).toContain("No new physical");
    expect(deviceBaseline.transportPolicy).toContain("remain stopped");
  });
});
