import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {createServer} from "node:http";
import path from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {chromium} from "playwright-core";

// Real component, isolated synthetic HTTP responses. No server/db/startup or
// provider imports, application auth, credentials, or real mutations.
const root=path.resolve("tests/browser/monetary-verification");
const built=await build({configFile:false,envFile:false,root,plugins:[react(),tailwindcss()],css:{postcss:{plugins:[]}},
  resolve:{alias:[
    {find:"@/hooks/use-auth",replacement:path.join(root,"auth.ts")},
    {find:"@",replacement:path.resolve("client/src")},
    {find:"@shared",replacement:path.resolve("shared")},
  ]},build:{write:false,minify:false},logLevel:"warn"});
const assets=new Map(built.output.map(a=>[`/${a.fileName}`,a.type==="asset"?a.source:a.code]));
const receipt={receiptId:"00000000-0000-4000-8000-000000000001",sourceReceiptId:"00000000-0000-4000-8000-000000000001",
  operation:"spectral_bundle_collateral",asset:"NXT",amountUnits:"99999999999912345678",feeUnits:"0",decimals:8,
  settlement:"internal_posted",inclusion:"verified",createdAt:"2026-11-18T00:00:00.000Z",blockNumber:1,commitment:"a".repeat(64),
  issuance:{asset:"WNUSD",amountUnits:"1",decimals:8,receiptId:"synthetic-issuance",positionId:"synthetic-position"}};
let state="verified";
const requests=[],forbidden=[],errors=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://fixture.invalid");
  requests.push(`${req.method} ${url.pathname}`);
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'");
  if(req.method!=="GET"){forbidden.push(`${req.method} ${url.pathname}`);res.writeHead(500).end();return;}
  if(url.pathname==="/favicon.ico"){res.writeHead(204).end();return;}
  if(url.pathname==="/blockchain"){res.setHeader("Content-Type","text/html");res.end(assets.get("/index.html"));return;}
  if(assets.has(url.pathname)){res.setHeader("Content-Type",url.pathname.endsWith(".css")?"text/css":"application/javascript");res.end(assets.get(url.pathname));return;}
  res.setHeader("Content-Type","application/json");
  if(url.pathname==="/api/monetary-verification/status"){
    res.end(JSON.stringify({version:1,enabledOperations:["spectral_bundle_collateral"],
      notice:"Synthetic verification rollout — other financial paths paused.",
      trust:"Application-managed NexusOS inclusion is not Bitcoin settlement or proof of reserves.",
      externalSettlementEnabled:false}));return;
  }
  if(url.pathname==="/api/monetary-verification/receipts"){
    if(req.headers["x-monetary-owner"]!=="synthetic-a"){
      forbidden.push("missing-or-mismatched-owner-binding");res.writeHead(409).end('{"error":"Owner changed"}');return;
    }
    if(state==="error"){res.writeHead(503).end('{"error":"synthetic evidence unavailable"}');return;}
    res.end(JSON.stringify({receipts:state==="empty"?[]:[{...receipt,inclusion:state==="tampered"?"reconciliation_required":"verified"}]}));return;
  }
  forbidden.push(req.url);res.writeHead(500).end('{"error":"Unexpected fixture request"}');
});
let browser;
try{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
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
  await page.goto(base+"/blockchain");
  await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).waitFor();
  await page.getByText("0.00000001 WNUSD",{exact:true}).waitFor();
  assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),1);
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll("*")).filter(el=>
      el.getBoundingClientRect().right>innerWidth+1).slice(-12).map(el=>({tag:el.tagName,classes:el.className,
        right:el.getBoundingClientRect().right,text:el.textContent?.slice(0,100)})));
    assert.deepEqual(overflow,[],`No horizontal overflow at ${width}px`);
    const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,
      overflowing:Array.from(document.querySelectorAll("*")).filter(el=>el.scrollWidth>el.clientWidth+1)
        .slice(-8).map(el=>({tag:el.tagName,cls:el.className,scroll:el.scrollWidth,client:el.clientWidth,
          text:el.textContent?.slice(0,100),wordBreak:getComputedStyle(el).wordBreak,whiteSpace:getComputedStyle(el).whiteSpace}))}));
    assert.ok(dimensions.scroll<=dimensions.width+1,
      `Document must not scroll horizontally at ${width}px: ${JSON.stringify(dimensions)}`);
  }
  state="error";
  await page.getByRole("button",{name:"Refresh owned receipt evidence"}).click();
  await page.getByText("Receipt evidence unavailable",{exact:true}).waitFor();
  assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),0,"Do not show cached success after read failure");
  state="tampered";
  await page.getByRole("button",{name:"Retry receipt check"}).click();
  await page.getByText("Reconciliation required",{exact:true}).waitFor();
  state="empty";
  await page.getByRole("button",{name:"Refresh owned receipt evidence"}).click();
  await page.getByText(/No newly verified records are available/).waitFor();
  await page.reload();
  await page.getByText(/No newly verified records are available/).waitFor();
  assert.deepEqual(forbidden,[]);
  assert.deepEqual(errors,[]);
  assert.ok(requests.filter(r=>r.endsWith("/api/monetary-verification/receipts")).length>=5);
  console.log("PASS: native receipt display, exact units, mobile widths, refresh failure, tampering, empty history and reload. All requests stayed synthetic and read-only.");
  await context.close();
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
