import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { build, type Rollup } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright-core";
import { preparedReconciliationExample } from "../shared/transaction-reconciliation-example";
import { HOST_SEMANTICS, RECONCILIATION_VERSION } from "../shared/transaction-reconciliation";

// Native browser, real shared component+engine; no shell effects/auth/database/providers.
const built=await build({configFile:false,envFile:false,
  root:path.resolve("tests/browser/transaction-reconciliation"),plugins:[react()],
  css:{postcss:{plugins:[]}},
  resolve:{dedupe:["react","react-dom"]},build:{write:false,minify:false},logLevel:"warn"}) as Rollup.RollupOutput;
const assets=new Map(built.output.map(a=>[`/${a.fileName}`,a.type==="asset"?a.source:a.code]));
const forbidden:string[]=[],errors:string[]=[];
const server=createServer((req,res)=>{
  const url=new URL(req.url!,"http://fixture.invalid");
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'");
  if(req.method!=="GET"){forbidden.push(`${req.method} ${url.pathname}`);res.writeHead(500).end();return;}
  const asset=assets.get(url.pathname);
  if(asset!==undefined){res.setHeader("Content-Type",url.pathname.endsWith(".css")?"text/css":"application/javascript");res.end(asset);return;}
  if(["/","/nexus-explorer","/spectral-mirror","/wls-verifier/"].includes(url.pathname)){
    res.setHeader("Content-Type","text/html");res.end(assets.get("/index.html"));return;
  }
  if(url.pathname==="/favicon.ico"){res.writeHead(204).end();return;}
  forbidden.push(`${req.method} ${url.pathname}`);res.writeHead(500).end();
});
await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
const env={...process.env};delete env.LD_LIBRARY_PATH;
const browser=await chromium.launch({headless:true,env,
  ...(existsSync("/repl/tools/bin/chromium")?{executablePath:"/repl/tools/bin/chromium"}:{}),
  args:["--no-sandbox","--disable-dev-shm-usage"]});
const json=await preparedReconciliationExample(), bundle=JSON.parse(json);
const file=(text:string)=>({name:"public.wlscompare",mimeType:"application/json",buffer:Buffer.from(text)});
try {
  for(const width of [1280,360]) {
    const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true});
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",msg=>{if(/violates.*Content Security Policy/.test(msg.text()))errors.push("CSP violation in comparison fixture");});
    await page.route("**/api/**",route=>{forbidden.push(route.request().url());return route.abort();});
    await page.goto(`${base}/nexus-explorer`);
    const panel=page.getByTestId("reconciliation");
    await panel.waitFor();
    // Navigate using the actual component links, never typed private evidence.
    await page.getByTestId("link-reconcile-spectral-mirror").click();
    await page.waitForURL("**/spectral-mirror");
    await page.getByTestId("link-reconcile-wls-verifier").click();
    await page.waitForURL("**/wls-verifier/");
    await page.getByTestId("link-reconcile-explorer").click();
    await page.waitForURL("**/nexus-explorer");
    const downloadWait=page.waitForEvent("download");
    await page.getByTestId("prepared-example").click();
    const exampleDownload=await downloadWait;
    assert.equal(exampleDownload.suggestedFilename(),"synthetic-example.wlscompare");
    await context.setOffline(true);
    async function check(text:string,label:string){
      await page.getByTestId("comparison-file").setInputFiles(file(text));
      await page.getByTestId("compare-evidence").click();
      await page.getByTestId("comparison-status").filter({hasText:label}).waitFor();
    }
    await check(json,"Matched");
    assert.match(await panel.innerText(),/No WLS-authored financial execution/);
    assert.match(await panel.innerText(),/Writes performed: 0/);
    assert.match(await panel.innerText(),/not independent checking/);
    const altered=structuredClone(bundle);altered.observedEvidence.record.amountUnits="101";
    await check(JSON.stringify(altered),"Mismatch");
    assert.match(await page.getByTestId("finding-0").innerText(),/record.amountUnits/);
    assert.match(await page.getByTestId("finding-0").innerText(),/100/);
    const missing=structuredClone(bundle);missing.observedEvidence=null;
    await check(JSON.stringify(missing),"Missing evidence");
    await page.getByTestId("append-resolution").click();
    await page.getByText(/Acknowledged, unresolved/).waitFor();
    await page.getByTestId("select-resolution-reason").selectOption("receipt-recovered");
    await page.getByTestId("support-file").setInputFiles(file(json));
    await page.getByTestId("append-resolution").click();
    await page.getByTestId("comparison-status").filter({hasText:"Matched"}).waitFor();
    assert.match(await panel.innerText(),/not an authoritative financial correction/);
    const exportedWait=page.waitForEvent("download");await page.getByTestId("export-comparison").click();
    const exported=await exportedWait, exportedPath=await exported.path();
    const saved=readFileSync(exportedPath!,"utf8"),parsed=JSON.parse(saved);
    assert.equal(parsed.original.observedEvidence,null);
    assert.equal(parsed.resolutions.length,2);
    await check(saved,"Matched");
    const fabricated=structuredClone(parsed);fabricated.resolutions[0].status="supported-checks-reconciled";
    await check(JSON.stringify(fabricated),"Missing evidence");
    assert.equal(await page.getByTestId("export-comparison").count(),0,"fabricated case is not exportable");
    const unsupported=structuredClone(bundle);unsupported.mode="wls-financial-execution";
    await check(JSON.stringify(unsupported),"Unsupported profile");
    const conflict=structuredClone(bundle);conflict.historyHeads=["a".repeat(64),"b".repeat(64)];
    await check(JSON.stringify(conflict),"Conflicting histories");
    const uncertain=structuredClone(bundle);uncertain.proposal.lifecycle="external-uncertain";
    await check(JSON.stringify(uncertain),"Missing evidence");
    assert.match(await panel.innerText(),/Preserve holds/);
    await check('{"privateNote":"DO-NOT-LEAK",',"Missing evidence");
    assert.ok(!(await panel.innerText()).includes("DO-NOT-LEAK"));
    await page.getByTestId("comparison-file").setInputFiles(file(" ".repeat(262145)));
    assert.equal(await page.getByTestId("compare-evidence").isDisabled(),true);
    await page.getByText("This file is larger than 256 KiB and was not read.",{exact:true}).waitFor();
    await page.getByTestId("comparison-file").setInputFiles({name:"invalid.wlscompare",mimeType:"application/json",buffer:Buffer.from([0xc3,0x28])});
    await page.getByTestId("compare-evidence").click();
    await page.getByText("The file is not valid UTF-8 text.",{exact:true}).waitFor();
    const bad=structuredClone(bundle);bad.semantics="unknown";
    await check(JSON.stringify(bad),"Unsupported profile");
    // Real public .wlsfinance preparation, still offline, without invented state.
    await page.getByText("Compare a saved receipt with Explorer",{exact:true}).click();
    const receipt=JSON.stringify(bundle.proposal.evidence);
    await page.getByTestId("original-receipt").setInputFiles(file(receipt));
    await page.getByTestId("observed-receipt").setInputFiles(file(receipt));
    await page.getByTestId("prepare-receipts").click();
    await page.getByTestId("comparison-status").filter({hasText:"Matched"}).waitFor();
    assert.match(await panel.innerText(),/Receipt-only mode does not check current state/);
    if(width===360) {
      await panel.evaluate(el=>{
        const nodes=[...el.querySelectorAll<HTMLElement>("*")].map(node=>({node,size:parseFloat(getComputedStyle(node).fontSize)}));
        for(const {node,size} of nodes)node.style.fontSize=`${size*2}px`;
      });
      assert.equal(await panel.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,"mobile panel does not overflow");
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"mobile document does not overflow");
    }
    await context.close();
  }
  for(const [source,needle] of [
    ["artifacts/nexusos/src/pages/nexus-explorer.tsx",'surface="explorer"'],
    ["artifacts/nexusos/src/pages/spectral-mirror.tsx",'surface="spectral-mirror"'],
    ["artifacts/wls-verifier/src/FinancialEvidenceCheck.tsx",'surface="wls-verifier"'],
  ]) assert.ok(readFileSync(source,"utf8").includes(needle),`${source}: real surface mounted`);
  if(process.argv.includes("--managed-verifier")) {
    // Exercise the real built artifact, not the isolated fixture's Vite setup.
    const context=await browser.newContext({viewport:{width:390,height:900}});
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",msg=>{if(/violates.*Content Security Policy/.test(msg.text()))errors.push("CSP violation in managed Verifier");});
    await page.goto("http://127.0.0.1:80/wls-verifier/");
    await page.getByTestId("reconciliation").waitFor();
    assert.equal(await page.getByTestId("reconciliation").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(19, 33, 31)","real artifact stylesheet was admitted by CSP");
    await context.setOffline(true);
    await page.getByTestId("comparison-file").setInputFiles(file(json));
    await page.getByTestId("compare-evidence").click();
    await page.getByTestId("comparison-status").filter({hasText:"Matched"}).waitFor();
    await context.close();
    console.log("PASS real managed Verifier build: shared React panel rendered and prepared bundle replayed offline.");
  }
  assert.deepEqual(forbidden,[]);assert.deepEqual(errors,[]);
  assert.equal(HOST_SEMANTICS,"public-finance-host-checks/1");assert.equal(bundle.version,RECONCILIATION_VERSION);
  console.log("PASS native Chromium desktop/360px: three-surface links, prepared offline replay, exact mismatch, missing/unsupported/conflicting/uncertain input, append-only resolution, safe export and public receipt preparation; zero API/provider writes.");
} finally {await browser.close();await new Promise<void>(r=>server.close(()=>r()));}
