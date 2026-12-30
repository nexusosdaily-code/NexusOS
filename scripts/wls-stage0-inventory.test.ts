import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import reviews from "../shared/wls-stage0-registration-reviews.json";
import assessments from "../shared/wls-stage0-assessments.json";
import inventory from "../shared/wls-capability-inventory.json";
import census from "../shared/wls-capability-census.json";
import { validateStage0Reviews, validateStage0Capabilities, buildStage0SourceCatalog, stage0ScopeAccepted } from "./wls-stage0-inventory.mjs";

describe("Stage 0 source inventory acceptance evidence",()=>{
  it("binds owner acceptance to the reviewed evidence, not a complete display label",()=>{
    expect(stage0ScopeAccepted(inventory)).toBe(true);
    for(const key of ["registrationReviewSha256","assessmentsSha256","sourceCatalogSha256"]){
      const changed=structuredClone(inventory);
      changed.stage0Review.acceptance[key]="0".repeat(64);
      expect(stage0ScopeAccepted(changed)).toBe(false);
    }
    const changed=structuredClone(inventory);changed.stage0Review.ownerAcceptance="pending";
    expect(stage0ScopeAccepted(changed)).toBe(false);
  });
  it("accounts for every declaration without claiming runtime or independent validation",()=>{
    expect(()=>validateStage0Reviews(reviews,census)).not.toThrow();
    expect(()=>validateStage0Capabilities({...inventory,capabilityReviews:assessments.capabilities})).not.toThrow();
    expect(reviews.rows).toHaveLength(census.registrations.length);
    expect(assessments.modules).toHaveLength(Object.keys(census.registrationFiles).length);
    expect(reviews.reviewMethod).toContain("not independent or runtime validation");
  });
  it.each(["missing","duplicate","identity","authority","gap","citation","private","stale"])("rejects %s review evidence",kind=>{
    const changed=structuredClone(reviews);
    if(kind==="missing")changed.rows.pop();
    if(kind==="duplicate")changed.rows[1]=changed.rows[0];
    if(kind==="identity")changed.rows[0].path="/invented";
    if(kind==="authority")changed.rows[0].authority="";
    if(kind==="gap")changed.rows[0].evidenceGap="";
    if(kind==="citation")changed.rows[0].citations[0].symbol="invented_unfindable_evidence";
    if(kind==="private")changed.rows[0].privacy="attached_assets/private-recording.mp4";
    if(kind==="stale")changed.rows[0].sourceSha256="0".repeat(64);
    expect(()=>validateStage0Reviews(changed,census)).toThrow();
  });
  it.each(["missing","duplicate","residual","source"])("rejects %s capability assessment",kind=>{
    const changed=structuredClone(assessments.capabilities);
    if(kind==="missing")changed.pop();
    if(kind==="duplicate")changed[1]=changed[0];
    if(kind==="residual")changed[0].residuals=[];
    if(kind==="source")changed[0].sources=["../../private"];
    expect(()=>validateStage0Capabilities({...inventory,capabilityReviews:changed})).toThrow();
  });
  it("pins source provenance and distinguishes retained distribution from authored WLS",()=>{
    const actual=JSON.stringify(buildStage0SourceCatalog(),null,2)+"\n";
    expect(actual).toBe(readFileSync("shared/wls-stage0-source-catalog.json","utf8"));
    expect(actual).toBe(readFileSync("client/public/wls-stage0-source-catalog.json","utf8"));
    expect(actual).toContain("Retained distribution artifact");
    expect(actual).not.toContain("attached_assets/");
  });
  it("retains explicit distinctions for protocol exchange, public writes and scaffold health",()=>{
    for(const path of ["/api/wls/files/offline/exchange","/api/nostr/publish"]){
      const row=reviews.rows.find(r=>r.effectiveEntryPoint===path)!;
      expect(row.authority.length).toBeGreaterThan(40);
      expect(row.evidenceGap.length).toBeGreaterThan(40);
    }
    expect(reviews.rows.filter(r=>r.source.startsWith("artifacts/api-server/src/"))).toHaveLength(7);
    expect(inventory.stage0Review.ownerAcceptance).toBe("founder-approved");
  });
});
