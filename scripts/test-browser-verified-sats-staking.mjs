import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {createServer} from "node:http";
import path from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {chromium} from "playwright-core";
import {randomUUID} from "node:crypto";
import {stakingEvidence,adapterHash} from "../tests/browser/adapter-evidence.mjs";

// Isolated real component, synthetic HTTP effects only. No app/server startup,
// database, credentials, external network or provider modules.
const preview=process.argv.includes("--preview");
const root=path.resolve("tests/browser/verified-sats-staking");
const built=await build({configFile:false,envFile:false,root,plugins:[react(),tailwindcss()],
  css:{postcss:{plugins:[]}},resolve:{alias:[
    {find:"@/hooks/use-auth",replacement:path.join(root,"auth.ts")},
    {find:"@",replacement:path.resolve("client/src")},{find:"@shared",replacement:path.resolve("shared")},
  ]},build:{write:false,minify:false},logLevel:"warn"});
const assets=new Map(built.output.map(a=>[`/${a.fileName}`,a.type==="asset"?a.source:a.code]));
const grants={ "synthetic-a":"00000000-0000-4000-8000-000000000001",
  "synthetic-b":"00000000-0000-4000-8000-000000000002" };
const posted=new Map(),declined=new Map(),attempts=[],forbidden=[],errors=[];
let mode="normal",release;
const quote={principalDelta:"-1000",rewardUnits:"0",penaltyUnits:"0",fundingUnits:"5000000",
  reservedRewardUnits:"5000000",feeSats:"0"};
const intent={operation:"stake",amountSats:1000,lockDays:7};
const exitIntent={operation:"unstake",stakeId:202};
const exitQuote={principalDelta:"1000",rewardUnits:"4999987",penaltyUnits:"13",fundingUnits:"0",
  reservedRewardUnits:"5000000",feeSats:"0"};
function offer(owner){
  const entry=[...posted.values()].find(v=>v.owner===owner);
  return {approvalId:grants[owner],intent:owner==="synthetic-b"?exitIntent:intent,
    expiresAt:"2099-01-01T00:00:00.000Z",reason:entry?"Already posted":null,quote:owner==="synthetic-b"?exitQuote:quote,
    ...(entry?{recoveryRequest:entry.body}:{})};
}
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,"http://fixture.invalid");
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'");
  if(url.pathname==="/favicon.ico"){res.writeHead(204).end();return;}
  if(url.pathname==="/" || url.pathname==="/lightning"){res.setHeader("Content-Type","text/html");res.end(assets.get("/index.html"));return;}
  if(assets.has(url.pathname)){res.setHeader("Content-Type",url.pathname.endsWith(".css")?"text/css":"application/javascript");res.end(assets.get(url.pathname));return;}
  res.setHeader("Content-Type","application/json");
  const owner=req.headers["x-monetary-owner"];
  if(url.pathname==="/api/verified-sats-staking" && grants[owner]){
    if(req.method==="GET"){res.end(JSON.stringify({offers:[offer(owner)],notice:"Synthetic approvals only; historical positions remain unavailable."}));return;}
    if(req.method==="POST"){
      let text="";for await(const chunk of req)text+=chunk;
      const body=JSON.parse(text);attempts.push({owner,body});
      const key=`${owner}:${body.requestId}`;
      if(declined.has(key)){res.writeHead(423).end(JSON.stringify(declined.get(key)));return;}
      assert.equal(body.approvalId,grants[owner]);
      if(owner==="synthetic-b"){
        assert.deepEqual(body.intent,exitIntent);assert.equal(body.maximumPenaltyUnits,"13");
      }else assert.deepEqual(body.intent,intent);
      const effects=owner==="synthetic-b"?exitQuote:quote;
      if(mode==="expired" || mode==="expired-truncated"){
        const truncated=mode==="expired-truncated";mode="normal";
        const refusal={outcome:"not_posted",requestId:body.requestId,approvalId:body.approvalId,
          requestDigest:adapterHash(body),reason:"Approval expired; obtain a new review"};
        declined.set(key,refusal);grants[owner]=randomUUID(); // a replacement review is now available
        if(truncated){res.writeHead(423);res.write('{"outcome":');setTimeout(()=>res.destroy(),25);return;}
        res.writeHead(423).end(JSON.stringify(refusal));return;
      }
      assert.equal(body.confirmPublic,true);
      if(!posted.has(key))posted.set(key,{owner,body,result:{ok:true,requestId:body.requestId,receiptId:`receipt-for-${owner}`,
        principalDelta:effects.principalDelta,rewardUnits:effects.rewardUnits,penaltyUnits:effects.penaltyUnits,feeSats:"0",linkedIssuance:"none",
        settlement:"internal_posted",publicEvidence:stakingEvidence(body),verification:{inclusion:"verified",blockNumber:1,commitment:"a".repeat(64)}}});
      if(mode==="truncated"){
        mode="normal";res.writeHead(200);res.write('{"ok":');
        setTimeout(()=>res.destroy(),25);return;
      }
      if(mode==="delayed"){mode="normal";await new Promise(resolve=>{release=resolve;});}
      if(mode==="invalid-public"){
        mode="normal";const result=structuredClone(posted.get(key).result);result.publicEvidence.record.amountUnits="999";
        res.end(JSON.stringify(result));return;
      }
      if(mode==="declined"){mode="normal";res.writeHead(409).end('{"error":"synthetic ambiguous refusal"}');return;}
      res.end(JSON.stringify(posted.get(key).result));return;
    }
  }
  forbidden.push(`${req.method} ${url.pathname}`);res.writeHead(500).end('{"error":"Unexpected fixture request"}');
});
let browser;
await new Promise(resolve=>server.listen(preview?5173:0,preview?"0.0.0.0":"127.0.0.1",resolve));
const base=`http://127.0.0.1:${server.address().port}`;
if(preview){
  console.log(`Synthetic staking preview at ${base}`);
}else{
  try{
    const env=Object.fromEntries(["PATH","HOME","TMPDIR","LD_LIBRARY_PATH","DISPLAY","XDG_CACHE_HOME"]
      .filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
    browser=await chromium.launch({headless:true,env,
      ...(existsSync("/repl/tools/bin/chromium")?{executablePath:"/repl/tools/bin/chromium"}:{}),
      args:["--no-sandbox","--disable-dev-shm-usage"]});
    const context=await browser.newContext();
    await context.route("**/*",route=>{
      if(new URL(route.request().url()).origin===base)return route.continue();
      forbidden.push(route.request().url());return route.abort();
    });
    await context.routeWebSocket(/.*/,socket=>{forbidden.push(socket.url());socket.close();});
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    const confirm=async()=>{
      await page.getByTestId("button-review-approved-intent").click();
      await page.getByRole("dialog").waitFor();
      if((await page.getByRole("dialog").textContent()).includes("Early-exit penalty")){
        await page.getByRole("dialog").getByText("0.00000013 NXT",{exact:true}).waitFor();
        await page.getByRole("dialog").getByText("0.04999987 NXT",{exact:true}).waitFor();
      }
      await page.getByTestId("button-confirm-post").click();
    };
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:900});
      await page.goto(base);
      await page.getByTestId("button-review-approved-intent").waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const box=await page.getByTestId("button-review-approved-intent").boundingBox();
      assert.ok(box.height>=44);
    }
    // Partial native response is not eligible for Chromium's transparent
    // pre-header retry. The UI must keep the original body through reload.
    mode="truncated";
    await confirm();
    await page.getByText(/outcome is unknown|Network response unavailable/).first().waitFor();
    assert.equal(attempts.length,1);assert.equal(posted.size,1);
    await page.reload();
    await page.getByTestId("button-retry-exact-request").click();
    await page.getByTestId("staking-receipt-result").waitFor();
    assert.deepEqual(attempts[0],attempts[1]);assert.equal(posted.size,1);
    await page.getByText("Inclusion verified",{exact:false}).waitFor();
    await page.getByRole("button",{name:"Use owner B"}).click();
    await page.getByTestId("button-review-approved-intent").waitFor();
    assert.equal(await page.getByTestId("staking-receipt-result").count(),0);
    mode="delayed";await confirm();
    await page.getByTestId("button-retry-exact-request").waitFor();
    await page.getByRole("button",{name:"Use owner A"}).click();
    await page.getByTestId("button-review-recovery").waitFor();
    release();
    await page.getByTestId("button-review-recovery").click();
    await page.getByTestId("button-confirm-post").click();
    await page.getByTestId("staking-receipt-result").waitFor();
    assert.equal(await page.getByText("receipt-for-synthetic-b",{exact:true}).count(),0);
    assert.equal(posted.size,2);
    await page.getByRole("button",{name:"Use owner B"}).click();
    await page.getByTestId("button-retry-exact-request").click();
    await page.getByText("receipt-for-synthetic-b",{exact:true}).waitFor();
    assert.equal(posted.size,2);
    for(const fault of ["invalid-public","declined"]){
      mode=fault;
      await page.getByTestId("button-review-recovery").click();
      await page.getByTestId("button-confirm-post").click();
      await page.getByText(fault==="declined"?/earlier outcome remains unresolved/:/response could not be confirmed/).first().waitFor();
      const original=attempts.at(-1);
      await page.reload();
      await page.getByRole("button",{name:"Use owner B"}).click();
      await page.getByTestId("button-retry-exact-request").click();
      await page.getByTestId("staking-receipt-result").waitFor();
      assert.deepEqual(attempts.at(-1),original);assert.equal(posted.size,2);
    }
    const before=attempts.length;
    await page.getByRole("button",{name:"Sign out fixture"}).click();
    await page.getByText("Sign in to view founder-approved staking operations.",{exact:false}).waitFor();
    assert.equal(await page.getByTestId("staking-receipt-result").count(),0);
    assert.equal(attempts.length,before);
    // A separate browser with unavailable storage must not post.
    const blocked=await context.newPage();
    await blocked.addInitScript(()=>{Storage.prototype.setItem=function(){throw new Error("synthetic storage failure");};});
    await blocked.goto(base);
    await blocked.getByTestId("button-review-recovery").click();
    await blocked.getByTestId("button-confirm-post").click();
    await blocked.getByText("Secure retry storage is unavailable.",{exact:false}).first().waitFor();
    assert.equal(attempts.length,before);
    for(const scenario of ["expired","expired-truncated"]){
      posted.clear();mode=scenario;
      await page.reload();
      await confirm();
      if(scenario==="expired-truncated"){
        await page.getByText(/response could not be confirmed|Network response unavailable|outcome is unknown/).first().waitFor();
        const exact=attempts.at(-1);
        await page.reload();
        await page.getByTestId("button-retry-exact-request").click();
        await page.getByText(/Not posted: Approval expired/).waitFor();
        assert.deepEqual(attempts.at(-1),exact);
      }else await page.getByText(/Not posted: Approval expired/).waitFor();
      const refused=attempts.at(-1);
      assert.equal(posted.size,0);
      assert.equal(await page.evaluate(()=>localStorage.getItem("verified-sats-staking:pending:synthetic-a")),null);
      await page.reload();await confirm();
      await page.getByTestId("staking-receipt-result").waitFor();
      assert.equal(posted.size,1);
      assert.notEqual(attempts.at(-1).body.requestId,refused.body.requestId);
      // A delayed copy of the declined request still cannot post.
      const response=await fetch(base+"/api/verified-sats-staking",{method:"POST",headers:{
        "content-type":"application/json","x-monetary-owner":"synthetic-a"},body:JSON.stringify(refused.body)});
      assert.equal((await response.json()).outcome,"not_posted");assert.equal(posted.size,1);
    }
    assert.deepEqual(forbidden,[]);assert.deepEqual(errors,[]);
    console.log("Verified staking browser checks passed: mobile sizes, exact amounts, confirmation loss, reload recovery, delayed account switching, sign-out, storage failure, expired unposted approvals, lost refusal confirmations and replacement approvals. Synthetic effects only.");
    await context.close();
  }finally{
    release?.();await browser?.close();await new Promise(resolve=>server.close(resolve));
  }
}
