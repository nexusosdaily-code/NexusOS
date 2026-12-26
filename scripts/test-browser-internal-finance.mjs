import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {existsSync} from "node:fs";
import {createServer} from "node:http";
import path from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {chromium} from "playwright-core";
import {bundleEvidence,stakingEvidence,adapterEnvelope} from "../tests/browser/adapter-evidence.mjs";

// Isolated real InternalFinancePanel + real generated hooks + real verifier section.
// Synthetic HTTP only: no app/server startup, database, credentials or external network.
const root=path.resolve("tests/browser/internal-finance");
const built=await build({configFile:false,envFile:false,root,plugins:[react(),tailwindcss()],
  css:{postcss:{plugins:[]}},resolve:{dedupe:["react","react-dom","@tanstack/react-query"],alias:[
    {find:"@/hooks/use-auth",replacement:path.join(root,"auth.ts")},
    {find:"@workspace/api-client-react",replacement:path.resolve("lib/api-client-react/src/index.ts")},
    {find:/^@tanstack\/react-query$/,replacement:path.resolve("node_modules/@tanstack/react-query")},
    {find:"@",replacement:path.resolve("client/src")},{find:"@shared",replacement:path.resolve("shared")},
  ]},build:{write:false,minify:false},logLevel:"warn"});
const assets=new Map(built.output.map(a=>[`/${a.fileName}`,a.type==="asset"?a.source:a.code]));

const ordered=v=>Array.isArray(v)?v.map(ordered):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,e])=>[k,ordered(e)])):v;
const sha=v=>createHash("sha256").update(JSON.stringify(ordered(v))).digest("hex");
const wallets={"synthetic-a":"NXT-AAAA-1111","synthetic-b":"NXT-BBBB-2222"};
const declined=new Map(),publicReads=[],quotes=new Map(),posted=new Map(),attempts=[],forbidden=[],errors=[];
let mode="normal",release,blockNumber=40,prev="0".repeat(64);
const stateFor=owner=>({version:1,notice:"Synthetic internal accounting notice",walletAddress:wallets[owner],
  nxtUnits8:"250000000",internalSats:"5000",isFounder:false,stakes:[],positions:[]});
function evidenceFor(owner,q,requestId){
  const receiptId=randomUUID(),from=wallets[owner],i=q.intent;
  const record={version:1,domain:"NEXUS_INTERNAL_FINANCE/1",receiptId,operation:"transfer",recordedAt:"2030-01-01T00:00:00.000Z",
    from,to:i.recipient,amountUnits:i.amountUnits,asset:i.asset,feeUnits:"0",effects:q.effects,
    authorisation:{kind:"authenticated_wallet_owner",requestDigest:sha({requestId,quoteId:q.quoteId,intent:i})},terms:{internalSatsPerNxt:"1000",externalSettlement:false}};
  const nonce=sha({n:receiptId});
  const block={version:1,blockNumber:++blockNumber,receiptId,commitment:sha({nonce,receipt:record}),previousHash:prev};
  const full={...block,hash:sha(block)};prev=full.hash;
  return {outcome:"posted",requestId,quoteId:q.quoteId,receiptId,blockNumber:full.blockNumber,evidence:{version:1,kind:"internal_finance",record,nonce,block:full},notice:"Synthetic recorded notice"};
}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,"http://fixture.invalid");
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:; object-src 'none'");
  if(url.pathname==="/favicon.ico"){res.writeHead(204).end();return;}
  if(url.pathname==="/"){res.setHeader("Content-Type","text/html");res.end(assets.get("/index.html"));return;}
  if(assets.has(url.pathname)){res.setHeader("Content-Type",url.pathname.endsWith(".css")?"text/css":"application/javascript");res.end(assets.get(url.pathname));return;}
  res.setHeader("Content-Type","application/json");
  const owner=req.headers["x-monetary-owner"];
  let body;if(req.method==="POST"){let t="";for await(const c of req)t+=c;body=JSON.parse(t);}
  if(wallets[owner]){
    if(url.pathname==="/api/internal-finance/state"&&req.method==="GET"){res.end(JSON.stringify(stateFor(owner)));return;}
    if(url.pathname==="/api/internal-finance/quote"&&req.method==="POST"){
      const i=body.intent;assert.equal(body.confirmPublic,true);assert.equal(i.operation,"transfer");
      const q={quoteId:randomUUID(),expiresAt:"2099-01-01T00:00:00.000Z",intent:i,
        effects:[{address:wallets[owner],asset:i.asset,deltaUnits:`-${i.amountUnits}`},{address:i.recipient,asset:i.asset,deltaUnits:i.amountUnits}],notice:"Synthetic quote notice"};
      quotes.set(q.quoteId,{owner,q});res.end(JSON.stringify(q));return;
    }
    if(url.pathname==="/api/internal-finance/post"&&req.method==="POST"){
      attempts.push({owner,body});
      const entry=quotes.get(body.quoteId);assert.equal(entry?.owner,owner);
      const key=`${owner}:${body.requestId}`;
      if(declined.has(body.requestId)){res.end(JSON.stringify(declined.get(body.requestId)));return;}
      if(mode==="decline"){mode="normal";const t={outcome:"not_posted",requestId:body.requestId,quoteId:body.quoteId,reason:"Quote expired"};declined.set(body.requestId,t);res.end(JSON.stringify(t));return;}
      if(mode!=="truncated-decline"&&!posted.has(key))posted.set(key,evidenceFor(owner,entry.q,body.requestId));
      if(mode==="truncated-decline"){mode="normal";res.writeHead(200);res.write('{"outcome":');setTimeout(()=>res.destroy(),25);return;}
      if(mode==="truncated"){mode="normal";res.writeHead(200);res.write('{"receiptId":');setTimeout(()=>res.destroy(),25);return;}
      if(mode==="delayed"){mode="normal";await new Promise(r=>{release=r;});}
      res.end(JSON.stringify(posted.get(key)));return;
    }
  }
  if(url.pathname==="/api/internal-finance/public"&&req.method==="GET"){
    publicReads.push(url.search);
    assert.equal(owner,undefined,"public read must not carry an owner header");
    const b=url.searchParams.has("before")?Number(url.searchParams.get("before")):Infinity;
    const all=[...posted.values()].map(p=>p.evidence).sort((x,y)=>y.block.blockNumber-x.block.blockNumber).filter(e=>e.block.blockNumber<b);
    const records=all.slice(0,2);
    res.end(JSON.stringify({records,nextCursor:all.length>2?records[1].block.blockNumber:null,notice:"Synthetic public notice"}));return;
  }
  forbidden.push(`${req.method} ${url.pathname}`);res.writeHead(500).end('{"error":"Unexpected fixture request"}');
});
let browser;
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base=`http://127.0.0.1:${server.address().port}`;
try{
  const env=Object.fromEntries(["PATH","HOME","TMPDIR","LD_LIBRARY_PATH","DISPLAY","XDG_CACHE_HOME"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  browser=await chromium.launch({headless:true,env,...(existsSync("/repl/tools/bin/chromium")?{executablePath:"/repl/tools/bin/chromium"}:{}),args:["--no-sandbox","--disable-dev-shm-usage"]});
  const context=await browser.newContext({acceptDownloads:true});
  await context.route("**/*",route=>{const u=route.request().url();if(u.startsWith("blob:")||new URL(u).origin===base)return route.continue();forbidden.push(u);return route.abort();});
  await context.routeWebSocket(/.*/,s=>{forbidden.push(s.url());s.close();});
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  const quoteTransfer=async(recipient,amount)=>{
    await page.getByTestId("text-balance-nxt").waitFor();
    await page.getByTestId("input-transfer-recipient").fill(recipient);
    await page.getByTestId("input-transfer-amount").fill(amount);
    await page.getByTestId("checkbox-transfer-public").check();
    await page.getByTestId("button-request-quote").click();
    await page.getByTestId("finance-quote").waitFor();
    await page.getByTestId("checkbox-confirm-post").check();
    await page.getByTestId("button-authorise-post").click();
  };
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});await page.goto(base);
    await page.getByTestId("text-balance-nxt").waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow at ${width}`);
  }
  assert.equal(await page.getByTestId("text-balance-nxt").textContent(),"2.50000000");

  // 1. Successful transfer with the real generated hooks; download evidence.
  await quoteTransfer("NXT-CCCC-3333","1.5");
  const receipt=page.getByTestId("finance-receipt");await receipt.waitFor();
  assert.match(await receipt.textContent(),/block #41/);
  assert.equal(attempts.length,1);
  assert.equal(await page.evaluate(()=>localStorage.getItem("internal-finance:pending:synthetic-a")),null);
  const [download]=await Promise.all([page.waitForEvent("download"),page.getByTestId("button-download-receipt").click()]);
  const evidencePath=await download.path();

  // 2. Lost response (truncated body) -> unknown, reload, recover identical request.
  mode="truncated";
  await quoteTransfer("NXT-CCCC-3333","0.25");
  await page.getByTestId("alert-pending-request").waitFor();
  await page.getByText(/outcome is unknown/).first().waitFor();
  assert.equal(attempts.length,2);
  await page.reload();
  await page.getByTestId("button-recover-request").click();
  await page.getByTestId("finance-receipt").waitFor();
  assert.equal(attempts.length,3);assert.deepEqual(attempts[2],attempts[1]);assert.equal(posted.size,2);

  // 3. Owner switch while the response is in flight: late response is dropped; A recovers the same request.
  mode="delayed";
  await quoteTransfer("NXT-CCCC-3333","0.1");
  while(!release)await new Promise(r=>setTimeout(r,20));
  await page.getByRole("button",{name:"Use owner B"}).click();
  await page.getByText("NXT-BBBB-2222",{exact:true}).waitFor();
  release();await page.waitForTimeout(300);
  assert.equal(await page.getByTestId("finance-receipt").count(),0);
  assert.equal(await page.getByTestId("alert-pending-request").count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("internal-finance:pending:synthetic-b")),null);
  await page.getByRole("button",{name:"Use owner A"}).click();
  await page.getByTestId("alert-pending-request").waitFor();
  const before=attempts.length;
  await page.getByTestId("button-recover-request").click();
  await page.getByTestId("finance-receipt").waitFor();
  assert.deepEqual(attempts[before],attempts[before-1]);assert.equal(posted.size,3);

  // 3b. Lost response, then definitive not_posted tombstone on recovery: pending cleared, no further posts possible.
  mode="truncated-decline";
  await quoteTransfer("NXT-CCCC-3333","0.05");
  await page.getByTestId("alert-pending-request").waitFor();
  const declinedBody=attempts.at(-1).body;
  mode="decline";
  await page.getByTestId("button-recover-request").click();
  await page.getByText("Not posted: Quote expired",{exact:true}).waitFor();
  assert.equal(await page.getByTestId("button-recover-request").count(),0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("internal-finance:pending:synthetic-a")),null);
  await page.reload();await page.getByTestId("text-balance-nxt").waitFor();
  assert.equal(await page.getByTestId("alert-pending-request").count(),0);
  assert.equal(posted.size,3);assert.ok(declined.has(declinedBody.requestId));
  assert.deepEqual(attempts.at(-1).body,declinedBody);

  // 4. Offline .wlsfinance check of the downloaded evidence, then a tampered copy.
  const n=forbidden.length,a=attempts.length;
  await context.setOffline(true);
  await page.getByTestId("input-financial-file").setInputFiles({name:"r.wlsfinance",mimeType:"application/json",buffer:(await import("node:fs")).readFileSync(evidencePath)});
  await page.getByTestId("button-check-financial").click();
  await page.getByTestId("result-financial").waitFor();
  assert.match(await page.getByTestId("result-financial").textContent(),/NXT-CCCC-3333/);
  const tampered=JSON.parse((await import("node:fs")).readFileSync(evidencePath,"utf8"));tampered.record.amountUnits="999";
  await page.getByTestId("input-financial-file").setInputFiles({name:"t.wlsfinance",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(tampered))});
  await page.getByTestId("button-check-financial").click();
  await page.getByTestId("text-financial-error").waitFor();
  assert.equal(await page.getByTestId("result-financial").count(),0);
  const issued=JSON.parse((await import("node:fs")).readFileSync(evidencePath,"utf8"));
  issued.record.operation="claim";issued.record.to=null;issued.record.asset="SATS";issued.record.amountUnits="800";
  issued.record.effects=[{address:issued.record.from,asset:"SATS",deltaUnits:"800"},
    {address:issued.record.from,asset:"NXT",deltaUnits:"200000000"}];
  issued.record.terms={internalSatsPerNxt:"1000",externalSettlement:false,historicalReconciliation:true,
    historicalReviewCommitment:"d".repeat(64),protocolIssuance:{profile:"positive_wallet_balances_and_locks_v1",
      rewardUnits:"200000000",circulationBeforeUnits:"1000000000",circulationAfterUnits:"1200000000",capUnits:"2100000000000000000"}};
  const reseal=e=>{
    e.block.commitment=sha({nonce:e.nonce,receipt:e.record});
    const {hash,...body}=e.block;e.block.hash=sha(body);return Buffer.from(JSON.stringify(e));
  };
  await page.getByTestId("input-financial-file").setInputFiles({name:"issued.wlsfinance",mimeType:"application/json",buffer:reseal(issued)});
  await page.getByTestId("button-check-financial").click();
  await page.getByTestId("text-financial-issuance").waitFor();
  assert.match(await page.getByTestId("text-financial-issuance").textContent(),/not an independent/);
  issued.record.terms.protocolIssuance.circulationBeforeUnits="2100000000000000000";
  issued.record.terms.protocolIssuance.circulationAfterUnits="2100000000200000000";
  await page.getByTestId("input-financial-file").setInputFiles({name:"over-cap.wlsfinance",mimeType:"application/json",buffer:reseal(issued)});
  await page.getByTestId("button-check-financial").click();
  await page.getByTestId("text-financial-error").waitFor();
  assert.equal(await page.getByTestId("result-financial").count(),0);
  assert.equal(forbidden.length,n);assert.equal(attempts.length,a);
  // V2 operation-specific arithmetic while completely offline. Tampered
  // terms are rehashed, so a hash-only checker would incorrectly accept them.
  const newEvidence=[
    bundleEvidence(randomUUID(),"100000000"),
    stakingEvidence({approvalId:randomUUID(),requestId:randomUUID(),intent:{operation:"stake",amountSats:1000,lockDays:7},confirmPublic:true}),
    stakingEvidence({approvalId:randomUUID(),requestId:randomUUID(),intent:{operation:"unstake",stakeId:7},maximumPenaltyUnits:"13",confirmPublic:true}),
  ];
  for(const ev of newEvidence){
    await page.getByTestId("input-financial-file").setInputFiles({name:`${ev.record.operation}.wlsfinance`,mimeType:"application/json",buffer:Buffer.from(JSON.stringify(ev))});
    await page.getByTestId("button-check-financial").click();await page.getByTestId("result-financial").waitFor();
    assert.match(await page.getByTestId("text-financial-notice").textContent(),/service-asserted/);
    const wrong=structuredClone(ev.record);
    if(wrong.operation==="bundle")wrong.terms.issuanceUnits8="44000001";
    else wrong.terms.rewardUnits="1";
    await page.getByTestId("input-financial-file").setInputFiles({name:"rehashed-tamper.wlsfinance",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(adapterEnvelope(wrong)))});
    await page.getByTestId("button-check-financial").click();await page.getByTestId("text-financial-error").waitFor();
    assert.equal(await page.getByTestId("result-financial").count(),0);
    const leaked=structuredClone(ev.record);leaked.privateNotes="synthetic secret";
    await page.getByTestId("input-financial-file").setInputFiles({name:"privacy.wlsfinance",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(adapterEnvelope(leaked)))});
    await page.getByTestId("button-check-financial").click();await page.getByTestId("text-financial-error").waitFor();
  }
  assert.equal(forbidden.length,n);assert.equal(attempts.length,a);
  await context.setOffline(false);

  // 5. Public records pagination: blocks 43,42 then 41; local verification cleared on page change.
  await page.getByTestId("button-records-latest").scrollIntoViewIfNeeded().catch(()=>{});
  await page.getByTestId("public-finance-pager").waitFor();
  const ids=[...posted.values()].map(p=>p.evidence).sort((x,y)=>y.block.blockNumber-x.block.blockNumber).map(e=>e.record.receiptId);
  await page.getByTestId(`finance-record-${ids[0]}`).waitFor();
  assert.equal(await page.getByTestId(`finance-record-${ids[2]}`).count(),0);
  await page.getByTestId(`button-verify-${ids[0]}`).click();
  await page.getByTestId(`verify-ok-${ids[0]}`).waitFor();
  await page.getByTestId("button-records-older").click();
  await page.getByTestId(`finance-record-${ids[2]}`).waitFor();
  assert.equal(await page.getByTestId(`finance-record-${ids[0]}`).count(),0);
  assert.ok(await page.getByTestId("button-records-older").isDisabled());
  assert.ok(publicReads.includes("?before=42"),publicReads.join(","));
  await page.getByTestId(`button-verify-${ids[2]}`).click();
  await page.getByTestId(`verify-ok-${ids[2]}`).waitFor();
  await page.getByTestId("button-records-latest").click();
  await page.getByTestId(`finance-record-${ids[0]}`).waitFor();
  assert.equal(await page.getByTestId(`verify-ok-${ids[0]}`).count(),0);
  assert.ok(await page.getByTestId("button-records-latest").isDisabled());
  for(const ev of newEvidence)posted.set(ev.record.receiptId,{evidence:ev});
  await page.reload();
  for(const ev of newEvidence.slice(0,2)){
    await page.getByTestId(`finance-record-${ev.record.receiptId}`).waitFor();
    await page.getByTestId(`button-verify-${ev.record.receiptId}`).click();
    await page.getByTestId(`verify-ok-${ev.record.receiptId}`).waitFor();
  }
  assert.match(await page.getByTestId("public-finance-records").textContent(),/principal_escrow|bundle_collateral/);

  assert.deepEqual(forbidden,[]);assert.deepEqual(errors,[]);
  console.log("Public pagination: Latest/Older with before cursor, verification cleared on page change, no owner header on public reads. "+"Internal finance browser checks passed: widths 320/390/1280, successful transfer, truncated-response reload recovery with identical request, late response after owner switch dropped and recovered, offline .wlsfinance check (valid + tampered). Synthetic effects only.");
  await context.close();
}finally{release?.();await browser?.close();await new Promise(r=>server.close(r));}
