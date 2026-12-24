import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeRegistrations, buildRegistrationEvidence } from "./wls-registration-evidence.mjs";
import { extractRoutes } from "./wls-inventory.mjs";
import census from "../shared/wls-capability-census.json";

describe("Stage 0 source-derived registration evidence", () => {
  it("resolves const prefixes without evaluating the application", () => {
    const source = 'const root="/api"; const prefix=root+"/files"; app.post(`${prefix}/send`, authenticate, async(req,res)=>{await storage.insertReceipt(); res.json({});});';
    const [row] = describeRegistrations("fixture.ts", source);
    expect(row.resolvedLocalPath).toBe("/api/files/send");
    expect(row.handlerReferences).toContain("authenticate");
    expect(row.directCallSymbols).toContain("storage.insertReceipt");
    expect(row.authorizationCandidates).toContain("authenticate");
    expect(row.effectCandidates).toContain("storage.insertReceipt");
    expect(row).not.toHaveProperty("handlerArguments");
  });
  it("does not mistake auth call occurrence for proven enforcement", () => {
    const [row] = describeRegistrations("fixture.ts", 'app.get("/x",()=>{if(false) requireAdmin();});');
    expect(row.authorizationCandidates).toContain("requireAdmin");
    expect(row.evidenceLimit).toMatch(/not enforcement/);
  });
  it("respects lexical shadowing, mutable bindings, parameters and runtime expressions", () => {
    const rows = describeRegistrations("fixture.ts", `
      const prefix="/outer";
      function first(){const prefix="/inner"; app.get(prefix+"/a",handler);}
      function second(prefix="/default"){app.get(prefix+"/b",handler);}
      function third(){let prefix="/mutable"; app.get(prefix+"/c",handler);}
      app.get(process.env.ROUTE_PATH,handler);
      app.get(prefix+"/d",handler);`);
    expect(rows.map(r=>r.resolvedLocalPath)).toEqual(["/inner/a",null,null,null,"/outer/d"]);
  });
  it("does not read secret argument values into callable names", () => {
    const [row] = describeRegistrations("fixture.ts", 'app.get("/safe",()=>getClient("private-value").send("private-payload"));');
    const text = JSON.stringify(row);
    expect(row.directCallSymbols).toContain("getClient().send");
    expect(text).not.toContain("private-value");
    expect(text).not.toContain("private-payload");
  });
  it("does not resolve outer constants through destructuring, catch or loop shadows", () => {
    const rows = describeRegistrations("fixture.ts", `
      const prefix="/outer";
      function f({prefix}) {app.get(prefix,h);}
      function g() {const {prefix}=settings; app.get(prefix,h);}
      try {} catch(prefix) {app.get(prefix,h);}
      for (const prefix of prefixes) {app.get(prefix,h);}
      app.get(prefix,h);`);
    expect(rows.map(r=>r.resolvedLocalPath)).toEqual([null,null,null,null,"/outer"]);
  });
  it("retains repeated declarations, fallback pages and source line provenance", () => {
    const source = 'app.get(prefix,h);\napp.get(prefix,h);\nconst x=<><Route path="/a"/><Route/></>;';
    const rows = describeRegistrations("fixture.tsx", source);
    expect(rows.map(({source,method,path})=>({source,method,path}))).toEqual(extractRoutes("fixture.tsx",source));
    expect(rows.slice(0,2).map(r=>[r.occurrence,r.line])).toEqual([[0,1],[1,2]]);
    expect(rows.at(-1)?.path).toBe("(fallback)");
  });
  it("bounds cyclic, future and computed constants rather than inventing paths", () => {
    const rows = describeRegistrations("fixture.ts", `
      const a=b; const b=a; app.get(a,h);
      app.get(future,h); const future="/later";
      app.get(buildPath(),h);`);
    expect(rows.every(r=>r.resolvedLocalPath===null)).toBe(true);
  });
  it("accounts for each pinned registration without promoting its review", () => {
    const current={registrations:census.registrations,files:census.registrationFiles};
    const evidence=buildRegistrationEvidence(p=>readFileSync(p,"utf8"),current);
    expect(evidence.rows).toHaveLength(census.registrations.length);
    expect(evidence.counts.pendingSemanticReview).toBe(0);
    expect(evidence.rows.every(r=>r.line>0 && /^[0-9a-f]{64}$/.test(r.sourceSha256))).toBe(true);
    expect(evidence.rows.filter(r=>r.reviewId)).toHaveLength(17);
    expect(JSON.stringify(evidence)).not.toMatch(/attached_assets\/|-----BEGIN|replit\.dev/);
  }, 30_000);
});
