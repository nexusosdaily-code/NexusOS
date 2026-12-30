import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareReconciliationJson, createResolution, prepareReceiptComparison,
  parseCaseJson, safeExportCase, verifyCaseJson } from "../shared/transaction-reconciliation";
import { integrationDigest } from "../shared/transaction-integration";
import { preparedReconciliationExample } from "../shared/transaction-reconciliation-example";
import { integrationFixture } from "./transaction-integration-fixtures";

const example=async()=>JSON.parse(await preparedReconciliationExample());
const compare=(b:unknown)=>compareReconciliationJson(JSON.stringify(b));
describe("inert shared reconciliation",()=>{
  it("matches current host checks without claiming WLS, independence or settlement",async()=>{
    const r=await compare(await example());
    expect(r.status).toBe("matched"); expect(r.writesPerformed).toBe(0);
    expect(r.checks.wlsExecution).toContain("No WLS"); expect(r.checks.independentChecking).toContain("not independent");
  });
  it.each(["transfer","bundle","stake"] as const)("retains foundation %s profiles",async kind=>{
    const fixture=await integrationFixture(kind), b=await example();
    b.proposal=fixture.proposal;b.context=fixture.context;b.observedEvidence=fixture.proposal.evidence;
    expect((await compare(b)).status).toBe("matched");
  });
  it("identifies exact altered amount, original values and provenance",async()=>{
    const b=await example(); b.observedEvidence.record.amountUnits="101";
    const r=await compare(b);
    expect(r.status).toBe("mismatch");
    expect(r.findings).toContainEqual(expect.objectContaining({path:"record.amountUnits",expected:'"100"',observed:'"101"'}));
    expect(r.findings[0].provenance).toContain("original");
  });
  it.each(["semantics","version"])("rejects incompatible %s without echo",async key=>{
    const b=await example();b[key]="private@example.com";
    const r=await compare(b);expect(r.status).toBe("unsupported-profile");
    expect(JSON.stringify(r)).not.toContain("private@example.com");
  });
  it("reports unavailable WLS execution rather than substituting bigint",async()=>{
    const b=await example();b.mode="wls-financial-execution";
    expect((await compare(b)).status).toBe("unsupported-profile");
  });
  it("separates missing receipts, stale states, held accounts, expired authority and ambiguous settlement",async()=>{
    for(const [mutate,status,path] of [
      [(b:any)=>b.observedEvidence=null,"missing-evidence","observedEvidence"],
      [(b:any)=>b.context.expectedSourceCommitment="d".repeat(64),"mismatch","sourceStateCommitment"],
      [(b:any)=>b.context.accountHeld=true,"mismatch","context.accountHeld"],
      [(b:any)=>b.context.now="2031-01-01T00:00:00.000Z","mismatch","authority.expiresAt"],
      [(b:any)=>b.proposal.lifecycle="external-uncertain","missing-evidence","proposal.lifecycle"],
      [(b:any)=>b.context.historyComplete=false,"missing-evidence","context.historyComplete"],
    ] as const) {
      const b=await example();mutate(b);const r=await compare(b);
      expect(r.status).toBe(status);expect(r.findings[0].path).toBe(path);expect(r.writesPerformed).toBe(0);
    }
  });
  it("only recovers exact committed duplicates even when owner is held",async()=>{
    const b=await example(); b.context.accountHeld=true;b.context.consumedRequestDigests=[b.proposal.requestDigest];
    expect((await compare(b)).status).not.toBe("matched");
    b.proposal.lifecycle="internal-posted";b.context.committedReceiptDigest=await integrationDigest(b.proposal.evidence);
    expect((await compare(b)).status).toBe("matched");
  });
  it("does not vote conflicting histories into truth",async()=>{
    const b=await example();b.historyHeads=["a".repeat(64),"b".repeat(64),"a".repeat(64)];
    expect((await compare(b)).status).toBe("conflicting-histories");
  });
  it("rejects malformed, excessive and private inputs without disclosure",async()=>{
    for(const text of ["{"," ".repeat(262145),JSON.stringify({...await example(),name:"private@example.com",notes:"secret"})]){
      const r=await compareReconciliationJson(text);expect(r.status).toBe("missing-evidence");
      expect(JSON.stringify(r)).not.toMatch(/private@example|secret/);
    }
    const b=await example();b.observedEvidence.record.authorisation.opening="private-secret";
    expect((await compare(b)).status).toBe("missing-evidence");
    await expect(parseCaseJson(JSON.stringify(b))).rejects.not.toThrow("private-secret");
  });
  it("preserves original evidence, appends linked resolutions and rechecks exported case",async()=>{
    const b=await example(), support=structuredClone(b);b.observedEvidence=null;
    const original=JSON.stringify(b);
    const c=await createResolution(original,JSON.stringify(support),"receipt-recovered",null);
    expect(c.original.observedEvidence).toBeNull();
    expect(c.resolutions[0].previous).toBe(await integrationDigest(b));
    const exported=await safeExportCase(c), checked=await verifyCaseJson(exported);
    expect(checked.report.status).toBe("matched");
    expect(checked.resolutionStatus).toContain("not an authoritative");
    expect(c.original).toEqual(JSON.parse(original));
  });
  it("acknowledges without resolving and rejects fabricated evidence, changed identity and chain",async()=>{
    const b=await example();b.observedEvidence=null;
    const ack=await createResolution(JSON.stringify(b),"","acknowledged",null);
    expect((await verifyCaseJson(JSON.stringify(ack))).report.status).toBe("missing-evidence");
    const support=await example();support.proposal.requestDigest="d".repeat(64);
    await expect(createResolution(JSON.stringify(b),JSON.stringify(support),"receipt-recovered",null)).rejects.toThrow();
    const forged=structuredClone(ack);forged.resolutions[0].status="supported-checks-reconciled";
    await expect(verifyCaseJson(JSON.stringify(forged))).rejects.toThrow();
    ack.resolutions[0].previous="e".repeat(64);
    await expect(verifyCaseJson(JSON.stringify(ack))).rejects.toThrow();
  });
  it("rejects arbitrary correction links, false recovered evidence and reordered records",async()=>{
    const b=await example();b.observedEvidence=null;
    const bad=await example();bad.observedEvidence.record.amountUnits="200";
    await expect(createResolution(JSON.stringify(b),JSON.stringify(bad),"receipt-recovered",null)).rejects.toThrow();
    await expect(createResolution(JSON.stringify(b),"","acknowledged","https://private.example")).rejects.toThrow();
    let c=await createResolution(JSON.stringify(b),"","acknowledged",null);
    c=await createResolution(JSON.stringify(c),"","acknowledged",null);
    c.resolutions.reverse();
    await expect(verifyCaseJson(JSON.stringify(c))).rejects.toThrow();
  });
  it("has no backend, wallet, provider or effect dispatcher imports",()=>{
    const src=readFileSync("shared/transaction-reconciliation.ts","utf8");
    expect(src).not.toMatch(/from ["'].*(?:server|pg|drizzle|lightning|dispatcher)|\bfetch\s*\(|localStorage/);
  });
  it("prepares real public receipts without fabricating private state or authority",async()=>{
    const b=await example(), receipt=JSON.stringify(b.proposal.evidence);
    const text=await prepareReceiptComparison(receipt,receipt), prepared=JSON.parse(text);
    expect(prepared.mode).toBe("public-receipt-check");
    expect(prepared.proposal).toBeUndefined();
    const r=await compareReconciliationJson(text);expect(r.status).toBe("matched");
    expect(r.checks.serviceAssertion).toContain("does not check current state");
    const missing=await prepareReceiptComparison(receipt,"");
    const c=await createResolution(missing,text,"receipt-recovered",null);
    expect((await verifyCaseJson(await safeExportCase(c))).report.status).toBe("matched");
    expect((await compareReconciliationJson(missing)).status).toBe("missing-evidence");
  });
});
