import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { compareTransactionJson, integrationDigest } from "../shared/transaction-integration";
import { integrationFixture } from "./transaction-integration-fixtures";
import { isPausedMonetaryRequest, assertMonetarySqlAllowed } from "../artifacts/api-server/server/monetary-policy";
// @ts-expect-error source discovery is an ESM script, not a production import
import { discover, extractCandidates, validateCoverage, routeFamily } from "./transaction-coverage.mjs";

describe("read-only transaction integration proposal",()=>{
  it.each(["transfer","bundle","stake"] as const)("compares current %s fixtures without execution",async kind=>{
    const {proposal,context}=await integrationFixture(kind),before=JSON.stringify(proposal);
    const result=await compareTransactionJson(before,context);
    expect(result).toMatchObject({outcome:"shadow-comparison-matched",writesPerformed:0,wlsAuthoredExecution:false,independentlyAuthenticated:false});
    expect(JSON.stringify(proposal)).toBe(before);
  });
  it.each(["amount","effect","unsupported","stale","receipt","held","history","uncertain","request","source","result","policy","private-field","old-profile","unretained-post"])("rejects %s instead of inventing verification",async mutation=>{
    const {proposal:p,context:c}=await integrationFixture("bundle");
    if(mutation==="amount")p.intent.amountUnits="100000001";
    if(mutation==="effect")p.effects[0].deltaUnits="-1";
    if(mutation==="unsupported")(p.intent as any).operation="provider-send";
    if(mutation==="stale")p.authority.expiresAt=c.now;
    if(mutation==="receipt")p.evidence=null;
    if(mutation==="held")c.accountHeld=true;
    if(mutation==="history")c.historyComplete=false;
    if(mutation==="uncertain")p.lifecycle="external-uncertain";
    if(mutation==="request")c.expectedRequestDigest="d".repeat(64);
    if(mutation==="source")c.expectedSourceCommitment="d".repeat(64);
    if(mutation==="result")c.expectedResultCommitment="d".repeat(64);
    if(mutation==="policy")(p as any).policyVersion="unknown";
    if(mutation==="private-field")(p.intent as any).userId="private-owner";
    if(mutation==="old-profile")(p as any).financialProfile="WLS-PY/1";
    if(mutation==="unretained-post")p.lifecycle="internal-posted";
    await expect(compareTransactionJson(JSON.stringify(p),c)).rejects.toThrow();
  });
  it("requires exact committed evidence for duplicate recovery, even under a later hold",async()=>{
    const {proposal:p,context:c}=await integrationFixture("stake");
    c.consumedRequestDigests=[p.requestDigest]; c.accountHeld=true;
    await expect(compareTransactionJson(JSON.stringify(p),c)).rejects.toThrow("Replay");
    c.committedReceiptDigest=await integrationDigest(p.evidence); p.lifecycle="internal-posted";
    p.authority.expiresAt="2029-01-01T00:00:00.000Z";
    expect((await compareTransactionJson(JSON.stringify(p),c)).outcome).toBe("recover-existing-evidence-only");
    p.evidence=null;
    await expect(compareTransactionJson(JSON.stringify(p),c)).rejects.toThrow();
  });
  it.each(["-0","01","1.1","1e3","9007199254740993.0","9223372036854775808"])("rejects noncanonical/out-of-range unit %s",async amount=>{
    const {proposal,context}=await integrationFixture();
    proposal.intent.amountUnits=amount;
    await expect(compareTransactionJson(JSON.stringify(proposal),context)).rejects.toThrow();
  });
  it("caps evidence before parsing and rejects executable capability injection",async()=>{
    const {proposal,context}=await integrationFixture();
    await expect(compareTransactionJson(" ".repeat(262145),context)).rejects.toThrow("budget");
    (proposal as any).execute="send-payment";
    await expect(compareTransactionJson(JSON.stringify(proposal),context)).rejects.toThrow();
  });
  it("does not import server, provider, database or VM effect dispatch",()=>{
    const text=readFileSync("shared/transaction-integration.ts","utf8");
    expect(text).not.toMatch(/from\s+["'][^"']*(?:server|pg|provider|wnsp_vm)|\bfetch\s*\(|\beval\s*\(/);
  });
});

describe("financial discovery change detector",()=>{
  const data=JSON.parse(readFileSync("shared/transaction-coverage.json","utf8"));
  const census=JSON.parse(readFileSync("shared/transaction-coverage-census.json","utf8"));
  it("pins the complete enumerated source set and all candidates",()=>{
    validateCoverage(data,census,discover());
  },60000);
  it.each([
    'app.post("/api/new-money", debit);',
    'router.get("/api/read-fee", async()=> changeLegacyNxt(db, owner, -1));',
    'pool.query("UPDATE newly_added_money SET balance=balance-1");',
    'db.update(newMoneyTable).set({balance: 0});',
    'vm.transferWallet(child);',
    'setInterval(()=>provider.payInvoice(invoice),1000);',
  ])("detects added route, hidden read fee, raw/ORM writer, subcall or job",snippet=>{
    const rows=extractCandidates("artifacts/api-server/server/new.ts",snippet);
    expect(rows.length).toBeGreaterThan(0);
    const current={files:{...census.files},candidates:[...census.candidates,...rows]};
    expect(()=>validateCoverage(data,census,current)).toThrow(/Unregistered/);
  });
  it("detects new caller files even when the lexical scanner misses their custom alias",()=>{
    expect(()=>validateCoverage(data,census,{files:{...census.files,"new-alias.ts":"a".repeat(64)},candidates:census.candidates})).toThrow(/Unregistered/);
  });
  it("does not copy SQL identity literals into public discovery anchors",()=>{
    const rows=extractCandidates("server/example.ts",`pool.query("UPDATE wallets SET balance=1 WHERE username='PRIVATE_FIXTURE_NAME'");`);
    expect(JSON.stringify(rows)).not.toContain("PRIVATE_FIXTURE_NAME");
    expect(rows.find((r:any)=>r.kind==="sql-mutation").literalMutationTargets).toEqual(["wallets"]);
  });
  it("retains unknown candidates as unreviewed, never verified by family association",()=>{
    expect(census.traces.length).toBe(census.candidates.length);
    expect(census.traces.filter((x:any)=>x.review==="unresolved").every((x:any)=>x.status==="unreviewed")).toBe(true);
    expect(data.families.some((x:any)=>x.status==="active-covered")).toBe(false);
  });
  it("checks source-traced new adapters and paused monetary POSTs against actual request policy",()=>{
    for(const row of census.candidates.filter((r:any)=>r.kind==="route")){
      const [method,path]=row.anchor.split(" "),family=routeFamily(row.anchor);
      if(method!=="POST" || !family)continue;
      if(path==="/api/admin/founding-owner-gift"){
        // Closed at the boundary with a Wallet workflow refusal; the pool guard still applies.
        expect(isPausedMonetaryRequest(method,path)).toBe(true);
        expect(()=>assertMonetarySqlAllowed("UPDATE wallets SET balance=balance-$1 WHERE id=$2",["1","fixture"])).toThrow();
        continue;
      }
      // Exact converted service-fee actions charge through internal finance.
      if(family==="metered-services" && ["/api/keys","/api/files/upload","/api/secure-documents","/api/secure-documents/:docId/read"].includes(path)){
        expect(isPausedMonetaryRequest(method,path),row.anchor).toBe(false);
        continue;
      }
      if(["internal-finance","public-adapters"].includes(family)){
        expect(isPausedMonetaryRequest(method,path),row.anchor).toBe(false);
      }else if(family!=="provider-recovery" && family!=="external-funding"){
        expect(isPausedMonetaryRequest(method,path),row.anchor).toBe(true);
      }
    }
  });
});
