import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {mkdir,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import path from "node:path";
import {build} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {chromium,firefox,webkit} from "playwright-core";

const engines={chromium,firefox,webkit};
const args=process.argv.slice(2),serve=args.includes("--serve");
assert.ok(!serve||args.length===1,"--serve cannot be combined with engines");
const requested=serve?[]:args.length?args:Object.keys(engines);
for(const name of requested)assert.ok(Object.hasOwn(engines,name),`Unknown browser engine: ${name}`);
assert.equal(new Set(requested).size,requested.length,"Duplicate engines are not a matrix");
const results=[];

// Actual page + Wouter + HTTP, local synthetic identities/data only.
const root=path.resolve("tests/browser/explorer");
const built=await build({configFile:false,envFile:false,root,plugins:[react(),tailwindcss()],
  css:{postcss:{plugins:[]}},resolve:{alias:[
    {find:"@/hooks/use-auth",replacement:path.join(root,"auth.tsx")},
    {find:"@",replacement:path.resolve("client/src")},
    {find:"@shared",replacement:path.resolve("shared")},
  ]},build:{write:false,minify:false},logLevel:"warn"});
const assets=new Map(built.output.map(a=>[`/${a.fileName}`,a.type==="asset"?a.source:a.code]));
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const at="2026-11-18T00:00:00.000Z";
const monetary={id:uuid(25),blockNumber:25,recordedAt:at,kind:"monetary",version:1,hash:"a".repeat(64),
  previousHash:"0".repeat(64),receiptId:uuid(100),commitment:"c".repeat(64),transactionCount:1,
  integrity:"public_linkage_checked",previousBlockNumber:24,nextBlockNumber:null};
const legacy=n=>({...monetary,id:uuid(n),blockNumber:n,kind:"legacy",version:null,hash:null,previousHash:null,receiptId:null,
  commitment:null,transactionCount:null,integrity:"legacy_unverified",previousBlockNumber:n? n-1:null,nextBlockNumber:n+1});
const fileBlock={...monetary,id:uuid(22),blockNumber:22,kind:"wls_file",receiptId:uuid(122),hash:"b".repeat(64),
  previousBlockNumber:21,nextBlockNumber:23};
const blocks=[monetary,...Array.from({length:25},(_,i)=>24-i===22?fileBlock:legacy(24-i))];
const contract={id:uuid(200),name:"Public example",slug:"public-example",description:"Explicitly public synthetic contract",deployedAt:at};
const execution={id:uuid(300),contractId:contract.id,contractName:contract.name,contractSlug:contract.slug,executedAt:at,
  cycleCount:14,halted:true,truncated:false,integrity:"legacy_unverified"};
const receipt={receiptId:uuid(100),sourceReceiptId:uuid(100),operation:"spectral_bundle_collateral",asset:"NXT",
  amountUnits:"99999999999912345678",feeUnits:"0",decimals:8,settlement:"internal_posted",inclusion:"verified",
  createdAt:at,blockNumber:25,commitment:"c".repeat(64),
  issuance:{asset:"WNUSD",amountUnits:"1",decimals:8,receiptId:uuid(101),positionId:uuid(102)}};
let mode="normal",expectedOwner="synthetic-a",delayA=false,heldA,onHeldA;
let delayConflict=false,heldConflict,onHeldConflict;
const requests=[],forbidden=[],errors=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url,"http://fixture.invalid");
  requests.push({method:req.method,path:url.pathname,query:url.search,owner:req.headers["x-monetary-owner"]});
  res.setHeader("Cache-Control","no-store");
  if(url.searchParams.get("clipboard")==="denied")
    res.setHeader("Permissions-Policy","clipboard-write=(), clipboard-read=()");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'");
  if(req.method!=="GET"){forbidden.push(req.method+" "+req.url);res.writeHead(500).end();return;}
  if(url.pathname==="/favicon.ico"){res.writeHead(204).end();return;}
  if(["/nexus-explorer","/blockchain","/app/public-example","/workspace/wls-files","/auth"].includes(url.pathname)){res.setHeader("Content-Type","text/html");res.end(assets.get("/index.html"));return;}
  if(assets.has(url.pathname)){res.setHeader("Content-Type",url.pathname.endsWith(".css")?"text/css":"application/javascript");res.end(assets.get(url.pathname));return;}
  res.setHeader("Content-Type","application/json");
  const json=data=>{if(!res.writableEnded&&!res.destroyed)res.end(JSON.stringify(data));};
  const page=items=>({items,total:items.length,limit:25,offset:0,observedAt:at});
  if(url.pathname==="/api/app/public-example")return json({...contract,source_code:"tune(520nm)",can_execute:true});
  if(url.pathname==="/api/app/public-example/executions")return json(page([execution]));
  if(url.pathname==="/api/app/public-example/state"){
    const owner=req.headers["x-monetary-owner"];
    if(owner!==expectedOwner){
      const rejectOwner=()=>{if(!res.writableEnded&&!res.destroyed)res.writeHead(409).end('{"error":"Owner changed"}');};
      if(delayConflict){heldConflict=rejectOwner;onHeldConflict?.();return;}
      rejectOwner();return;
    }
    return json({state:[{key:"private-key",value:"PRIVATE state "+owner,updated_at:at}],
      contract_nxt_balance:owner==="synthetic-a"?"9007199254740993.00000001":"2.00000000",truncated:false,observedAt:at});
  }
  if(url.pathname==="/api/explorer/overview")return json({blockCount:26,highestBlockNumber:25,numberingGaps:0,monetaryBlockCount:1,publicExecutionCount:1,observedAt:at});
  if(url.pathname==="/api/explorer/blocks"){
    if(mode==="error"){res.writeHead(503).end('{"error":"Synthetic unavailable"}');return;}
    const offset=Number(url.searchParams.get("offset")||0);
    return json({...page(blocks.slice(offset,offset+25)),total:26,offset});
  }
  if(url.pathname.startsWith("/api/explorer/blocks/")){
    const id=url.pathname.split("/").at(-1),block=blocks.find(b=>String(b.blockNumber)===id||b.id===id||b.hash===id);
    if(!block){res.writeHead(404).end('{"error":"Not found"}');return;}
    return json({block});
  }
  if(url.pathname==="/api/explorer/receipts")return json(page(mode==="empty"?[]:[mode==="tampered"?
    {...monetary,integrity:"reconciliation_required",hash:null,previousHash:null,receiptId:null,commitment:null,transactionCount:null}:monetary]));
  if(url.pathname.startsWith("/api/explorer/receipts/"))return json({block:monetary});
  if(url.pathname==="/api/explorer/contracts")return json(page([contract]));
  if(url.pathname.startsWith("/api/explorer/contracts/"))return json({contract});
  if(url.pathname==="/api/explorer/executions")return json(page([execution]));
  if(url.pathname.startsWith("/api/explorer/execution/"))return json({execution});
  if(url.pathname==="/api/explorer/search"){
    if(url.searchParams.get("q")==="#"){res.writeHead(400).end('{"error":"Invalid search"}');return;}
    return json({results:url.searchParams.get("q")==="25"?[{type:"block",id:"25",label:"Block #25"}]:[],observedAt:at});
  }
  if(url.pathname==="/api/explorer/owned-builds"){
    return (req.headers["x-wls-owner"]===expectedOwner)
      ? json({receipts:[],observedAt:at}) : res.writeHead(409).end('{"error":"Owner changed"}');
  }
  if(url.pathname==="/api/explorer/owned"){
    const owner=req.headers["x-monetary-owner"];
    if(owner!==expectedOwner){
      const rejectOwner=()=>{if(!res.writableEnded&&!res.destroyed)res.writeHead(409).end('{"error":"Owner changed"}');};
      if(delayConflict){heldConflict=rejectOwner;onHeldConflict?.();return;}
      rejectOwner();return;
    }
    if(mode==="owner-error"){res.writeHead(503).end('{"error":"Evidence unavailable"}');return;}
    const result={receipts:[{...receipt,amountUnits:owner==="synthetic-b"?"2":receipt.amountUnits}],
      payments:[{intentId:uuid(400),transactionId:1,receiptId:uuid(401),amountSats:"100",feeReserveSats:"10",
        feeSats:"2",state:"settled",inclusion:"reconciliation_required",createdAt:at,paymentHash:"b".repeat(64)}],
      observedAt:at,historyLimit:50};
    if(mode==="malformed")result.payments[0].state="unsupported_paid_flag";
    if(url.searchParams.get("id")&&url.searchParams.get("id")!==receipt.receiptId)result.receipts=[];
    if(delayA&&owner==="synthetic-a"){heldA=()=>json(result);onHeldA?.();return;}
    return json(result);
  }
  forbidden.push(req.url);res.writeHead(500).end('{"error":"Unexpected fixture request"}');
});
server.on("upgrade",(req,socket)=>{forbidden.push("socket:"+req.url);socket.destroy();});
await new Promise(resolve=>server.listen(serve?5175:0,serve?"0.0.0.0":"127.0.0.1",resolve));
const base=`http://127.0.0.1:${server.address().port}`;
if(serve){
  console.log(`Isolated synthetic explorer: ${base}`);
}else{
  try{
    const failures=[];
    for(const name of requested){
      try{await checkEngine(name);}catch(error){failures.push(error);console.error(`FAIL ${name}: ${error.message}`);}
    }
    if(failures.length)throw new AggregateError(failures,"Requested explorer engine checks failed");
    console.log(`PASS complete requested matrix: ${requested.join(", ")}. Linux engines only; not physical Safari/iPhone verification.`);
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await mkdir("generated-artifacts/explorer",{recursive:true});
    await writeFile("generated-artifacts/explorer/results.json",JSON.stringify({requested,results},null,2)+"\n");
  }
}

async function checkEngine(name){
let browser;
const result={engine:name,status:"running",clipboard:null};
results.push(result);
mode="normal";expectedOwner="synthetic-a";delayA=false;delayConflict=false;
heldA=heldConflict=onHeldA=onHeldConflict=undefined;
requests.length=forbidden.length=errors.length=0;
try{
  const env=Object.fromEntries(["PATH","HOME","TMPDIR","DISPLAY","XDG_CACHE_HOME",
    "FONTCONFIG_FILE","FONTCONFIG_PATH","XDG_DATA_DIRS",
    ...(name==="chromium"?[]:["LD_LIBRARY_PATH","LIBGL_ALWAYS_SOFTWARE","EGL_PLATFORM",
      "__EGL_VENDOR_LIBRARY_FILENAMES","LIBGL_DRIVERS_PATH","GIO_EXTRA_MODULES",
      "GST_PLUGIN_SYSTEM_PATH_1_0","GST_PLUGIN_SCANNER_1_0"]),
  ].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  browser=await engines[name].launch({headless:true,env,...(name==="chromium"?{
    ...(existsSync("/repl/tools/bin/chromium")?{executablePath:"/repl/tools/bin/chromium"}:{}),
    args:["--no-sandbox","--disable-dev-shm-usage"]}:{})}).catch(cause=>{
      throw new Error(`Cannot launch requested engine ${name}. Run node node_modules/playwright-core/cli.js install ${name} and provide compatible host libraries; unavailable is NOT passed.`,{cause});
    });
  result.version=browser.version();
  const context=await browser.newContext({serviceWorkers:"block"});
  await context.route("**/*",route=>{
    if(new URL(route.request().url()).origin===base)return route.continue();
    forbidden.push(route.request().url());return route.abort();
  });
  await context.routeWebSocket(/.*/,socket=>{forbidden.push(socket.url());socket.close();});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base+"/nexus-explorer?view=blocks&type=block&id=25");
  await page.getByRole("region",{name:"Selected record detail"}).waitFor();
  await page.getByText(monetary.hash,{exact:true}).waitFor();
  await page.getByText("V1",{exact:true}).waitFor();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`No document overflow at ${width}px`);
  }
  await page.goto(base+"/nexus-explorer?view=blocks&type=block&id=1");
  await page.getByRole("link",{name:"Previous block #0",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("id")==="0");
  await page.getByText("No previous block in this snapshot",{exact:true}).waitFor();
  await page.goto(base+"/nexus-explorer?view=blocks&type=block&id=999");
  await page.getByText("Public record not found",{exact:true}).waitFor();
  assert.equal(await page.getByRole("region",{name:"Selected record detail"}).getByText(monetary.hash,{exact:true}).count(),0);
  await page.goto(base+"/nexus-explorer?view=blocks&type=block&id=22");
  const evidenceLink=page.getByRole("link",{name:"Open my WLS file evidence",exact:true});
  await evidenceLink.waitFor();
  const evidencePath="/workspace/wls-files#wls-receipt-v1="+fileBlock.receiptId;
  assert.equal(await evidenceLink.getAttribute("href"),evidencePath);
  await evidenceLink.click();
  await page.getByText("Only the sender or recipient can open this receipt.",{exact:false}).waitFor();
  await page.getByRole("link",{name:"Sign in",exact:true}).click();
  await page.getByRole("heading",{name:"Fixture sign-in destination"}).waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem("auth_redirect")),evidencePath);
  await page.goto(base+"/nexus-explorer?view=blocks&type=block&id=25");
  await page.getByRole("button",{name:"Close detail",exact:true}).click();
  await page.getByRole("button",{name:"Next",exact:true}).click();
  await page.waitForURL(/offset=25/);
  await page.getByRole("button",{name:"Previous",exact:true}).click();
  await page.waitForURL(url=>!url.searchParams.has("offset")||url.searchParams.get("offset")==="0");
  await page.getByRole("button",{name:"Public receipts",exact:true}).click();
  await page.waitForURL(/view=receipts/);
  await page.goBack();
  await page.getByRole("button",{name:"Blocks",exact:true}).getAttribute("aria-current").then(v=>assert.equal(v,"page"));
  mode="error";
  await page.getByRole("button",{name:"Refresh evidence",exact:true}).click();
  await page.getByRole("alert").filter({hasText:"Blocks could not be loaded"}).waitFor();
  assert.equal(await page.getByText("Public linkage checked",{exact:true}).count(),0);
  mode="normal";
  await page.getByRole("button",{name:"Try again",exact:true}).click();
  await page.getByText("Public linkage checked",{exact:true}).first().waitFor();
  await page.locator("header input").fill("#");
  await page.getByRole("button",{name:"Find public records"}).click();
  await page.getByText("Invalid explorer request",{exact:true}).waitFor();
  await page.locator("header input").fill("25");
  await page.getByRole("button",{name:"Find public records"}).click();
  await page.waitForURL(/q=25/);
  await page.getByRole("region",{name:"Search results"}).getByRole("link").click();
  await page.getByRole("region",{name:"Selected record detail"}).getByText(monetary.hash,{exact:true}).waitFor();
  await page.getByRole("link",{name:"Public receipt record",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("type")==="receipt");
  await page.getByRole("link",{name:"Containing block #25",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("type")==="block");
  await page.getByRole("link",{name:"Previous block #24",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("id")==="24");
  await page.getByRole("link",{name:"Next block #25",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("id")==="25");
  // Chromium supports permission grants. Firefox/WebKit use native user-gesture
  // writes and keyboard paste into a fixture-only donor (no API replacements).
  if(name==="chromium")await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
  const copy=page.getByRole("region",{name:"blocks results"}).getByRole("button",{name:"Copy identifier"}).first();
  const copiedValue=await copy.evaluate(el=>el.parentElement.querySelector("span[title]").title);
  await copy.click();
  if(name==="chromium"){
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),copiedValue,"Exact native clipboard bytes");
    result.clipboard="native Clipboard API write/read";
  }else{
    await page.getByRole("textbox",{name:"Synthetic clipboard paste target"}).focus();
    await page.keyboard.press("Control+V");
    const pasted=await page.getByRole("textbox",{name:"Synthetic clipboard paste target"}).inputValue();
    if(pasted===copiedValue){
      result.clipboard="native user-gesture write and keyboard paste";
    }else{
      await page.getByText("Copy unavailable. Select and copy the identifier manually.",{exact:true}).first().waitFor();
      result.clipboard="unavailable: native write refused; manual-copy notice verified";
    }
  }
  // A second, non-trustworthy local origin exercises native API unavailability.
  // Intercept every request and transport it ONLY to the existing loopback
  // server. No DNS lookup or socket to an external host is permitted.
  const deniedBase=`http://explorer-unavailable.test:${server.address().port}`;
  const denied=await browser.newContext({serviceWorkers:"block"});
  await denied.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin===deniedBase&&route.request().method()==="GET"){
      const response=await route.fetch({url:base+url.pathname+url.search,maxRedirects:0});
      assert.ok(response.status()<300,"Unavailable fixture never redirects");
      return route.fulfill({response});
    }
    forbidden.push(route.request().url());return route.abort();
  });
  await denied.routeWebSocket(/.*/,socket=>{forbidden.push(socket.url());socket.close();});
  const deniedPage=await denied.newPage();
  deniedPage.setDefaultTimeout(5000);
  deniedPage.on("pageerror",e=>errors.push(e.message));
  await deniedPage.goto(deniedBase+"/nexus-explorer?clipboard=denied");
  assert.equal(await deniedPage.evaluate(()=>isSecureContext),false);
  assert.equal(await deniedPage.evaluate(()=>typeof navigator.clipboard),"undefined");
  await deniedPage.getByRole("region",{name:"blocks results"}).getByRole("button",{name:"Copy identifier"}).first().click();
  await deniedPage.getByText("Copy unavailable. Select and copy the identifier manually.",{exact:true}).first().waitFor();
  await deniedPage.setViewportSize({width:320,height:900});
  assert.ok(await deniedPage.evaluate(()=>document.documentElement.scrollWidth<=321&&innerWidth===320),
    "Clipboard-unavailable notice fits 320px");
  result.clipboardDenied="native API unavailable on non-secure local origin; manual-copy notice verified";
  await denied.close();
  const searchReads=requests.filter(r=>r.path==="/api/explorer/search").length;
  await page.locator("header input").fill("Ψ(1,2,H)");
  await page.getByRole("button",{name:"Find public records"}).click();
  await page.getByRole("region",{name:"Search results"}).getByText(/not a public wallet-history/).waitFor();
  assert.equal(requests.filter(r=>r.path==="/api/explorer/search").length,searchReads);
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await page.getByRole("button",{name:"Executions",exact:true}).click();
  await page.getByText("Public example",{exact:true}).waitFor();
  await page.getByRole("region",{name:"executions results"}).getByRole("link",{name:"Inspect",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("type")==="execution"&&url.searchParams.get("id")===execution.id);
  await page.getByRole("region",{name:"Selected record detail"}).getByText(execution.id,{exact:true}).waitFor();
  await page.getByRole("button",{name:"Contracts",exact:true}).click();
  await page.getByText("Explicitly public synthetic contract",{exact:true}).waitFor();
  await page.getByRole("region",{name:"contracts results"}).getByRole("link",{name:"Inspect",exact:true}).click();
  await page.waitForURL(url=>url.searchParams.get("type")==="contract"&&url.searchParams.get("id")===contract.id);
  await page.getByRole("region",{name:"Selected record detail"}).getByText(contract.id,{exact:true}).waitFor();
  await page.getByRole("button",{name:"My receipts",exact:true}).click();
  await page.getByRole("link",{name:"Sign in to view My receipts"}).waitFor();
  assert.equal(requests.filter(r=>r.path==="/api/explorer/owned").length,0);
  await page.getByRole("button",{name:"Use synthetic owner A"}).click();
  await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).waitFor();
  await page.getByText("0.00000001 WNUSD",{exact:true}).waitFor();
  await page.getByText("Provider reports settled",{exact:true}).first().waitFor();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(width=>document.documentElement.scrollWidth<=width+1&&innerWidth===width,width),
      `Private receipts fit ${width}px without viewport expansion`);
  }
  await page.getByRole("textbox",{name:"Look up your older receipt or payment intent by UUID"}).fill(receipt.receiptId);
  await page.getByRole("button",{name:"Look up exact ID"}).click();
  await page.waitForURL(url=>url.searchParams.get("id")===receipt.receiptId);
  await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).waitFor();
  assert.ok(requests.some(r=>r.path==="/api/explorer/owned"&&r.query===`?id=${receipt.receiptId}`&&r.owner==="synthetic-a"));
  await page.getByRole("button",{name:"Latest 50",exact:true}).click();
  await page.waitForURL(url=>!url.searchParams.has("id"));
  await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).waitFor();
  expectedOwner="synthetic-b";delayConflict=true;
  const conflictSeen=new Promise(resolve=>{onHeldConflict=resolve;});
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await Promise.race([conflictSeen,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Old-tab owner recheck did not start")),5000))]);
  await page.getByText(/Checking the current owner and source evidence/).waitFor();
  assert.equal(await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).count(),0);
  heldConflict();
  await page.getByText("Account context changed",{exact:true}).waitFor();
  assert.equal(await page.getByText("Provider reports settled",{exact:true}).count(),0);
  delayConflict=false;expectedOwner="synthetic-a";
  await page.getByRole("button",{name:"Try again",exact:true}).click();
  await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).waitFor();
  mode="owner-error";
  await page.getByRole("button",{name:"Refresh evidence",exact:true}).click();
  await page.getByText("Owned receipt evidence is unavailable",{exact:true}).waitFor();
  assert.equal(await page.getByText("Provider reports settled",{exact:true}).count(),0);
  mode="malformed";
  const malformedResponse=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/explorer/owned"&&r.status()===200);
  await page.getByRole("button",{name:"Try again",exact:true}).click();
  await (await malformedResponse).finished();
  await page.waitForFunction(()=>!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Refresh evidence")?.disabled);
  await page.getByText("Owned receipt evidence is unavailable",{exact:true}).waitFor();
  assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),0);
  mode="normal";delayA=true;
  const oldRequestSeen=new Promise(resolve=>{onHeldA=resolve;});
  await page.getByRole("button",{name:"Try again",exact:true}).click();
  await Promise.race([oldRequestSeen,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Old owner read did not start")),5000))]);
  assert.ok(heldA,"Old owner request must really be pending");
  expectedOwner="synthetic-b";
  await page.getByRole("button",{name:"Use synthetic owner B"}).click();
  await page.getByText("0.00000002 NXT",{exact:true}).waitFor();
  heldA();delayA=false;
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).count(),0);
  // Switch the frontend identity back while A has a previous successful cache.
  // The actual HTTP request is held: neither owner's cached success may appear.
  expectedOwner="synthetic-a";delayA=true;
  const changedOwnerSeen=new Promise(resolve=>{onHeldA=resolve;});
  await page.getByRole("button",{name:"Use synthetic owner A"}).click();
  await Promise.race([changedOwnerSeen,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Changed frontend owner read did not start")),5000))]);
  await page.getByText(/Checking the current owner and source evidence/).waitFor();
  assert.equal(await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).count(),0);
  assert.equal(await page.getByText("0.00000002 NXT",{exact:true}).count(),0);
  await page.getByRole("button",{name:"Synthetic sign out"}).click();
  await page.getByRole("link",{name:"Sign in to view My receipts"}).waitFor();
  heldA();delayA=false;
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("0.00000002 NXT",{exact:true}).count(),0);
  assert.equal(await page.getByText("999,999,999,999.12345678 NXT",{exact:true}).count(),0);
  // Same-document back/forward must not restore private successes after logout.
  await page.getByRole("button",{name:"Blocks",exact:true}).click();
  await page.goBack();
  await page.getByRole("link",{name:"Sign in to view My receipts"}).waitFor();
  assert.equal(await page.getByText("Provider reports settled",{exact:true}).count(),0);
  await page.goForward();
  await page.getByRole("button",{name:"Blocks",exact:true}).getAttribute("aria-current").then(v=>assert.equal(v,"page"));
  await page.goBack();
  const readsBeforeReload=requests.filter(r=>r.path==="/api/explorer/owned").length;
  await page.reload();
  await page.getByRole("link",{name:"Sign in to view My receipts"}).waitFor();
  assert.equal(requests.filter(r=>r.path==="/api/explorer/owned").length,readsBeforeReload);
  assert.equal(await page.getByText("Provider reports settled",{exact:true}).count(),0);
  mode="tampered";
  await page.getByRole("button",{name:"Public receipts",exact:true}).click();
  await page.getByRole("button",{name:"Refresh evidence",exact:true}).click();
  await page.getByText("Reconciliation required",{exact:true}).waitFor();
  mode="empty";
  await page.getByRole("button",{name:"Refresh evidence",exact:true}).click();
  await page.getByText("No public commitment rows",{exact:true}).waitFor();
  await page.reload();
  await page.getByText("No public commitment rows",{exact:true}).waitFor();
  expectedOwner="synthetic-a";mode="normal";
  const stateReads=requests.filter(r=>r.path.endsWith("/state")).length;
  await page.goto(base+"/app/public-example");
  await page.getByRole("button",{name:/History/}).click();
  await page.getByText("Execution record · unverified inclusion",{exact:true}).waitFor();
  assert.equal((await page.textContent("body")).includes("PRIVATE"),false);
  await page.getByRole("button",{name:/Private state/}).click();
  await page.getByText(/No state request is made while signed out/).waitFor();
  assert.equal(requests.filter(r=>r.path.endsWith("/state")).length,stateReads);
  await page.getByRole("button",{name:"Use synthetic owner A"}).click();
  await page.getByText('"PRIVATE state synthetic-a"',{exact:true}).waitFor();
  await page.getByText("9007199254740993.00000001 NXT",{exact:true}).waitFor();
  for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`Private app state overflow at ${width}px`);
  }
  expectedOwner="synthetic-b";delayConflict=true;
  const privateConflictSeen=new Promise(resolve=>{onHeldConflict=resolve;});
  await page.getByRole("button",{name:"Refresh private state",exact:true}).click();
  await Promise.race([privateConflictSeen,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Private state recheck did not start")),5000))]);
  await page.getByText(/Rechecking private state/).waitFor();
  assert.equal(await page.getByText('"PRIVATE state synthetic-a"',{exact:true}).count(),0);
  heldConflict();delayConflict=false;
  await page.getByText(/Account context changed/).waitFor();
  await page.getByRole("button",{name:"Use synthetic owner B"}).click();
  await page.getByText('"PRIVATE state synthetic-b"',{exact:true}).waitFor();
  await page.getByRole("button",{name:"Synthetic sign out"}).click();
  await page.getByText(/No state request is made while signed out/).waitFor();
  assert.equal(await page.getByText('"PRIVATE state synthetic-b"',{exact:true}).count(),0);
  assert.deepEqual(forbidden,[]);assert.deepEqual(errors,[]);
  assert.ok(requests.every(r=>r.method==="GET"));
  result.requests=requests.length;
  result.forbidden=forbidden.length;
  result.scenarios="navigation/search/detail/neighbor/version/pagination/history; exact units/IDs; 320/390/1280px; invalid/missing/malformed/tampered/unavailable; held owner conflicts/changed owners/late responses/sign-out/reload; public app history/private state";
  await context.close();
  await browser.close();browser=undefined;
  result.status="passed";
  console.log(`PASS ${name} (${result.version}): ${result.scenarios}; clipboard: ${result.clipboard}; synthetic read-only local HTTP only.`);
}catch(error){
  result.status="failed";result.error=error.stack;
  throw error;
}finally{
  heldA?.();
  heldConflict?.();
  await browser?.close();
}
}
