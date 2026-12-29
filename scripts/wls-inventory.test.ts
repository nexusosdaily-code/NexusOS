import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { extractRoutes, validateInventory, renderInventory, registrationCoverage, serviceFields } from "./wls-inventory.mjs";
import inventory from "../shared/wls-capability-inventory.json";
import census from "../shared/wls-capability-census.json";

const current = () => structuredClone({ registrations: census.registrations, files: census.registrationFiles });
describe("Stage 0 inventory coverage and drift", () => {
  // Two full-source subprocess scans; 5 s is too short under parallel suites.
  it("keeps generated disclosures and the pinned route census current", { timeout: 60_000 }, () => {
    execFileSync(process.execPath, ["scripts/wls-inventory.mjs", "--check"]);
    execFileSync(process.execPath, ["scripts/generate-development-record.mjs", "--check"]);
  });
  it("extracts real registrations, ignores comments and preserves unresolved paths", () => {
    const code = `// app.get("/not-a-route", handler)
      app.get("/public", handler); router.post(prefix + "/private", handler);
      app.use(middleware); const fixture = 'router.get("/fake", x)';
      const page = <><Route path="/vm" /><Route path={dynamic} /><Route /></>;`;
    expect(extractRoutes("fixture.tsx", code)).toEqual([
      {source:"fixture.tsx", method:"GET", path:"/public"},
      {source:"fixture.tsx", method:"POST", path:"(dynamic path or middleware — review pending)"},
      {source:"fixture.tsx", method:"USE", path:"(dynamic path or middleware — review pending)"},
      {source:"fixture.tsx", method:"PAGE", path:"/vm"},
      {source:"fixture.tsx", method:"PAGE", path:"(dynamic path — review pending)"},
      {source:"fixture.tsx", method:"PAGE", path:"(fallback)"}
    ]);
  });
  it("rejects added, removed and changed route registrations and registration sources", () => {
    for (const mutate of [
      c => c.registrations.push({source:"new.ts",method:"GET",path:"/new"}),
      c => c.registrations.pop(),
      c => { c.registrations[0].path = "/changed"; },
      c => { c.files["server/new-routes.ts"] = "a".repeat(64); }
    ]) {
      const changed = current(); mutate(changed);
      expect(() => validateInventory(inventory, census, changed)).toThrow(/census drift/);
    }
  });
  it("rejects changed reviewed source, missing authority and invalid evidence references", () => {
    expect(() => validateInventory(inventory, census, current(), p =>
      p === "shared/wls-core-runtime.ts" ? "changed runtime" : readFileSync(p,"utf8"))).toThrow(/source drift/);
    const missing = structuredClone(inventory); missing.components[0].authority = "";
    expect(() => validateInventory(missing,census,current())).toThrow(/authority/);
    const unsafe = structuredClone(inventory); unsafe.components[0].evidence = ["attached_assets/private.mp4"];
    expect(() => validateInventory(unsafe,census,current())).toThrow(/Unsafe reference/);
    const unknown = structuredClone(inventory); unknown.components[0].capabilities.push("unreviewed-host");
    expect(() => validateInventory(unknown,census,current())).toThrow(/Unknown capability/);
  });
  it("accounts for every registration once without promoting pending routes", () => {
    const rows = registrationCoverage(inventory,census);
    expect(rows.filter(r => r.reviewId)).toEqual(census.reviewCoverage);
    expect(rows).toHaveLength(census.registrations.length);
    expect(rows.filter(r => r.reviewId)).toHaveLength(17);
    expect(rows.filter(r => r.reviewId === "internal-finance").map(r => [r.method, r.path])).toEqual([
      ["GET", "/api/internal-finance/public"],
      ["GET", "/api/internal-finance/state"],
      ["POST", "(dynamic path or middleware — review pending)"],
    ]);
    expect(rows.filter(r => r.status === "pending")).toHaveLength(0);
    expect(rows.filter(r=>r.boundaryReviewId)).toHaveLength(census.registrations.length);
    expect(rows.filter(r => r.source === "server/manual-social-routes.ts").map(r => r.status))
      .toEqual(Array(6).fill("source-reviewed-with-gaps"));
    expect(rows.filter(r => r.source === "server/wls-build-routes.ts").map(r => r.status))
      .toEqual(Array(7).fill("source-reviewed-with-gaps"));
    const md = renderInventory(inventory,census);
    for (const row of inventory.serviceReviews) {
      for (const field of serviceFields) expect(md).toContain(row[field]);
      for (const route of row.registrations) expect(md).toContain(route.effectivePath);
    }
    expect(inventory.unreviewedCapabilities).toEqual([]);
  });
  it("rejects missing boundaries, duplicate or fictitious associations and silently closed gaps", () => {
    for (const mutate of [
      d => { d.serviceReviews[0].identity = ""; },
      d => { d.serviceReviews[0].registrations[0].effectivePath = ""; },
      d => { d.serviceReviews[0].registrations[0].occurrence = 99; },
      d => { d.serviceReviews[0].registrations.push(d.serviceReviews[0].registrations[0]); },
      d => { d.unreviewedCapabilities.push("network"); },
      d => { d.serviceReviews[0].sources = ["attached_assets/private.json"]; },
    ]) {
      const changed = structuredClone(inventory); mutate(changed);
      expect(() => validateInventory(changed,census,current())).toThrow();
    }
    const changedCensus = structuredClone(census); changedCensus.reviewCoverage.pop();
    expect(() => validateInventory(inventory,changedCensus,current())).toThrow(/coverage drift/);
    for (const source of ["server/manual-social-provider.ts","server/wave-vault-storage.ts","artifacts/nexusos/site-ingress.mjs"]) {
      expect(() => validateInventory(inventory,census,current(), p => p === source ? "changed dependency" : readFileSync(p,"utf8")))
        .toThrow(/source drift/);
    }
  });
  it("retains incomplete status and evidence gaps in both public representations", () => {
    const md = renderInventory(inventory,census);
    const ui = readFileSync("client/src/components/wls-capability-inventory.tsx","utf8");
    expect(md).toBe(readFileSync("docs/wls-capability-trust-inventory.md","utf8"));
    expect(md).toBe(readFileSync("client/public/wls-capability-trust-inventory.md","utf8"));
    expect(readFileSync("shared/wls-capability-census.json","utf8"))
      .toBe(readFileSync("client/public/wls-capability-census.json","utf8"));
    expect(md).toContain("Stage 0 is complete");
    expect(md).toContain("Founder accepted the scope and exclusions");
    expect(ui).toContain('@shared/wls-capability-inventory.json');
    for (const field of ["boundaries", "components", "capabilities", "coverageGaps", "serviceReviews", "unreviewedCapabilities"])
      expect(ui).toContain(`inventory.${field}`);
    const complete = structuredClone(inventory); complete.stage0Review.ownerAcceptance = "pending";
    expect(() => validateInventory(complete,census,current())).toThrow(/scope acceptance/);
  });
});
