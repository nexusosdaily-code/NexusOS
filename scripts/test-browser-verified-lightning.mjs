import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { chromium } from "playwright-core";

// The real owner-bound controls, isolated from app startup, providers, wallets
// and persistent data. Even unexpected same-origin requests are rejected.
const preview = process.argv.includes("--preview");
const root = path.resolve("tests/browser/verified-lightning");
const built = await build({ configFile: false, envFile: false, root, plugins: [react(),tailwindcss()],
  css: { postcss: { plugins: [] } }, resolve: { alias: [
    {find:"@/hooks/use-auth",replacement:path.join(root,"auth.ts")},
    {find:"@",replacement:path.resolve("client/src")}, {find:"@shared",replacement:path.resolve("shared")},
  ] }, build: { write:false,minify:false }, logLevel:"warn" });
const assets = new Map(built.output.map(a => [`/${a.fileName}`,a.type === "asset" ? a.source : a.code]));
const endpoint = "/api/lightning/verified-payments", id = "00000000-0000-4000-8000-000000000001";
const payment = { intentId:id,transactionId:1,receiptId:"synthetic-receipt",amountSats:"100",feeReserveSats:"10",feeSats:null,
  state:"pending",inclusion:"not_included",createdAt:"2026-11-18T00:00:00.000Z",paymentHash:"a".repeat(64) };
let currentOwner = "synthetic-a", payments = preview ? [{...payment,state:"settled",feeSats:"2",inclusion:"verified"}] : [{...payment}];
let unavailable = false, slowRead;
const forbidden = [], errors = [], preparations = [], actions = [];
const server = createServer(async (req,res) => {
  const url = new URL(req.url,"http://synthetic.invalid");
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'");
  if (req.method === "GET" && url.pathname === "/favicon.ico") { res.writeHead(204).end(); return; }
  if (req.method === "GET" && url.pathname === "/") { res.setHeader("Content-Type","text/html"); res.end(assets.get("/index.html")); return; }
  if (req.method === "GET" && assets.has(url.pathname)) {
    res.setHeader("Content-Type",url.pathname.endsWith(".css") ? "text/css" : "application/javascript");
    res.end(assets.get(url.pathname)); return;
  }
  res.setHeader("Content-Type","application/json");
  if (req.method === "GET" && url.pathname === "/api/external-funding/receipts") {
    res.end(JSON.stringify({records:[{
      record:{version:1,profile:"prospective_bitcoin_entitlement",receiptId:"00000000-0000-4000-8000-000000000099",
        operation:"funding_verified",address:"NXT-SYNTHETIC-PUBLIC",asset:"BTC",network:"bitcoin-mainnet",
        amountSats:"500",feeSats:"0",priorReceiptId:null},
      nonce:"synthetic",commitment:"synthetic",blockNumber:0,
    }],nextCursor:null,notice:"Synthetic prospective receipt only"})); return;
  }
  if (req.headers["x-monetary-owner"] !== currentOwner) { res.writeHead(409).end('{"error":"Owner changed"}'); return; }
  if (req.method === "GET" && url.pathname === endpoint) {
    const snapshot = structuredClone(currentOwner === "synthetic-a" ? payments : []);
    if (slowRead) await slowRead;
    if (unavailable) { res.writeHead(503).end('{"error":"Synthetic evidence unavailable"}'); return; }
    res.end(JSON.stringify({payments:snapshot})); return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.method === "POST" && url.pathname === "/api/lightning/verified-pay") {
    preparations.push(body); forbidden.push("new reservation POST");
    res.writeHead(423).end('{"error":"Blocked"}'); return;
  }
  if (req.method === "POST" && url.pathname.startsWith(`${endpoint}/${id}/`)) {
    const action = url.pathname.split("/").at(-1); actions.push(action);
    if (action === "submit") {
      payments[0].state = "reconciliation_required";
      res.writeHead(503).end('{"error":"Synthetic send timeout"}'); return;
    }
    if (action === "reconcile") { payments[0] = {...payment,state:"settled",feeSats:"2",inclusion:"reconciliation_required"}; }
    else if (action === "include") payments[0].inclusion = "verified";
    else { forbidden.push(url.pathname); res.writeHead(400).end("{}"); return; }
    res.end('{"ok":true}'); return;
  }
  forbidden.push(`${req.method} ${url.pathname}`); res.writeHead(500).end('{"error":"Unexpected fixture request"}');
});
await new Promise(resolve => server.listen(preview ? 5000 : 0,"0.0.0.0",resolve));
if (preview) console.log("Synthetic payment preview listening on 5000; no app/provider/database imports.");
else {
  let browser;
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const env = Object.fromEntries(["PATH","HOME","TMPDIR","LD_LIBRARY_PATH","DISPLAY","XDG_CACHE_HOME"]
      .filter(k => process.env[k]).map(k => [k,process.env[k]]));
    browser = await chromium.launch({headless:true,env,
      ...(existsSync("/repl/tools/bin/chromium") ? {executablePath:"/repl/tools/bin/chromium"} : {}),
      args:["--no-sandbox","--disable-dev-shm-usage"]});
    const context = await browser.newContext({viewport:{width:390,height:844}});
    await context.route("**/*",route => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      forbidden.push(route.request().url()); return route.abort();
    });
    await context.routeWebSocket(/.*/,socket => {forbidden.push(socket.url());socket.close();});
    const page = await context.newPage();
    page.on("pageerror",e => errors.push(e.message));
    await page.goto(base);
    // New preparation is unavailable: no invoice input, disabled control, explanation shown.
    await page.getByTestId("notice-new-reservation-unavailable").waitFor();
    await page.getByText(/not evidence of externally spendable Bitcoin/).waitFor();
    assert.ok(await page.getByTestId("button-reserve-unavailable").isDisabled());
    assert.equal(await page.getByLabel("BOLT11 payment invoice").count(),0);
    assert.equal(await page.getByRole("button",{name:"Reserve verified payment",exact:true}).count(),0);
    // A prior reserved obligation is still listed and is never auto-sent.
    await page.getByRole("heading",{name:"Pending submission",exact:true}).waitFor();
    await page.getByText("Wallet: NXT-SYNTHETIC-PUBLIC",{exact:true}).waitFor();
    assert.equal(actions.length,0,"Prior obligation is not auto-submitted");
    await page.reload();
    await page.getByRole("button",{name:"Submit reserved payment once",exact:true}).click();
    await page.getByRole("heading",{name:"Reconciliation required",exact:true}).waitFor();
    assert.deepEqual(actions,["submit"]);
    await page.getByRole("button",{name:"Check provider settlement only",exact:true}).click();
    await page.getByRole("heading",{name:"Provider settled",exact:true}).waitFor();
    await page.getByText("Inclusion reconciliation required",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Check or recover inclusion only",exact:true}).click();
    await page.getByText("Inclusion verified",{exact:true}).waitFor();
    assert.deepEqual(actions,["submit","reconcile","include"]);
    for (const width of [320,390,1280]) {
      await page.setViewportSize({width,height:900});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1),`No overflow at ${width}`);
    }
    mkdirSync("generated-artifacts/verified-lightning",{recursive:true});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:"generated-artifacts/verified-lightning/mobile.png",fullPage:true});
    unavailable = true;
    await page.getByRole("button",{name:"Refresh Lightning payment evidence",exact:true}).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),0,"Hide cached success on failure");
    unavailable = false;
    await page.getByRole("button",{name:"Refresh Lightning payment evidence",exact:true}).click();
    await page.getByText("Inclusion verified",{exact:true}).waitFor();
    // The shared session changed before this tab's auth UI caught up.
    currentOwner = "synthetic-b";
    await page.getByRole("button",{name:"Refresh Lightning payment evidence",exact:true}).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("synthetic-owner",{detail:"synthetic-b"})));
    await page.getByText(/No new verified Lightning payment intents/).waitFor();
    assert.equal(await page.getByText(id,{exact:true}).count(),0);
    // An old owner's delayed read cannot populate the new owner's query.
    currentOwner = "synthetic-a";
    let release;
    slowRead = new Promise(resolve => {release=resolve;});
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("synthetic-owner",{detail:"synthetic-a"})));
    await page.getByText("Loading owned Lightning payments…",{exact:true}).waitFor();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("synthetic-owner",{detail:"synthetic-b"})));
    currentOwner = "synthetic-b"; slowRead = undefined; release();
    await page.getByText(/No new verified Lightning payment intents/).waitFor();
    assert.equal(await page.getByText("Inclusion verified",{exact:true}).count(),0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("synthetic-owner",{detail:""})));
    await page.getByText("Sign in to inspect your Lightning payments.",{exact:true}).waitFor();
    assert.deepEqual(forbidden,[]); assert.deepEqual(errors,[]);
    assert.equal(preparations.length,0);
    // Back to owner A: the prior obligation record is still present and recoverable (not deleted).
    currentOwner = "synthetic-a";
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("synthetic-owner",{detail:"synthetic-a"})));
    await page.getByText(id,{exact:true}).waitFor();
    await page.getByRole("button",{name:"Check or recover inclusion only",exact:true}).waitFor();
    assert.ok(await page.getByTestId("button-reserve-unavailable").isDisabled());
    assert.deepEqual(forbidden,[]); assert.deepEqual(errors,[]);
    console.log("PASS: new reservation preparation unavailable (no request), prior reserved obligation submit-once, lost responses, reconciliation, inclusion-only recovery, fresh-owner isolation and unavailable evidence; all I/O synthetic.");
    await context.close();
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
}
