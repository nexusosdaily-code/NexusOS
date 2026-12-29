// Public development-page check. Desktop/narrow Chromium are engine checks,
// not new physical-device evidence or proof of independent distribution.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createHash } from "node:crypto";

const isolated = process.argv.includes("--isolated");
let fixture;
if (isolated) {
  const { createServer } = await import("vite");
  const { default: react } = await import("@vitejs/plugin-react");
  const { default: tailwind } = await import("@tailwindcss/vite");
  fixture = await createServer({
    configFile:false, root:process.cwd(), publicDir:"client/public",
    css:{postcss:{plugins:[]}},
    optimizeDeps:{entries:["scripts/fixtures/wls-inventory-browser.tsx"]},
    resolve:{alias:{"@shared":`${process.cwd()}/shared`}},
    plugins:[react(),tailwind(),{
      name:"isolated-inventory-page",
      configureServer(server) {
        server.middlewares.use(async(req,res,next)=>{
          if (req.url?.split("?")[0] !== "/development-record") return next();
          try {
            const html=await server.transformIndexHtml("/development-record",
              '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/wls-inventory-browser.tsx"></script></body></html>');
            res.setHeader("Content-Type","text/html"); res.end(html);
          } catch(error) {next(error);}
        });
      },
    }], server:{host:"127.0.0.1",port:0},
  });
  await fixture.listen();
}
assert.ok(isolated || process.env.REPLIT_DEV_DOMAIN, "A running development preview is required");
const origin = isolated ? `http://127.0.0.1:${fixture.httpServer.address().port}` : `https://${process.env.REPLIT_DEV_DOMAIN}`;
const inventory = JSON.parse(await readFile("shared/wls-capability-inventory.json", "utf8"));
const metadata = JSON.parse(await readFile("shared/wls-capability-inventory-meta.json", "utf8"));
const browser = await chromium.launch({ executablePath: process.env.WNSP_TEST_CHROMIUM_PATH || "/repl/tools/bin/chromium",
  headless: true, args: ["--no-sandbox"] });
try {
  for (const [width, textScale] of [[1280,1],[390,1],[320,2]]) {
    const context = await browser.newContext({ viewport: {width,height:900}, serviceWorkers:"block", acceptDownloads:true });
    const mutations = [], errors = [], apiRequests = [];
    try {
      await context.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.pathname.startsWith("/api/")) apiRequests.push(url.pathname);
        if (!["GET","HEAD","OPTIONS"].includes(request.method())) {
          mutations.push(`${request.method()} ${url.pathname}`); return route.abort();
        }
        if (url.origin !== origin) return route.abort();
        // No sign-in or database access is needed to read the public page.
        if (url.pathname === "/api/auth/me")
          return route.fulfill({status:401,contentType:"application/json",body:'{"message":"Not authenticated"}'});
        if (url.pathname.startsWith("/api/"))
          return route.fulfill({status:404,contentType:"application/json",body:"{}"});
        return route.continue();
      });
      const page = await context.newPage();
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(`${origin}/development-record#wls-capability-inventory`, {waitUntil:"networkidle"});
      const section = page.locator("#wls-capability-inventory");
      await section.waitFor({state:"visible"});
      assert.ok((await section.innerText()).includes(inventory.status));
      assert.ok((await section.innerText()).includes(metadata.baseCommit));
      for (const row of inventory.components) {
        const details = section.locator("details").filter({has:page.getByText(row.name,{exact:true})});
        await details.locator("summary").focus();
        await page.keyboard.press("Enter");
        assert.equal(await details.getAttribute("open"), "");
        for (const field of ["implementation","demonstrated","profiles","host","authority","distribution","privacy","gaps"])
          assert.ok((await details.innerText()).includes(row[field]), `${row.name}: ${field} readable`);
      }
      for (const row of inventory.serviceReviews) {
        const details = section.locator("details").filter({has:page.getByText(row.name,{exact:true})});
        await details.locator("summary").focus();
        await page.keyboard.press("Enter");
        for (const field of ["mounts","background","providers","identity","storage","financial","privacy","evidence","gaps"])
          assert.ok((await details.innerText()).includes(row[field]), `${row.name}: ${field} readable`);
        for (const route of row.registrations)
          assert.ok((await details.innerText()).includes(`${route.method} ${route.effectivePath}`));
      }
      const pending = section.locator("details").filter({has:page.getByText("Source review coverage and deferred evidence",{exact:true})});
      await pending.locator("summary").click();
      for (const id of inventory.unreviewedCapabilities) assert.ok((await pending.innerText()).includes(id));
      for (const row of metadata.pendingBySource) assert.ok((await pending.innerText()).includes(`${row.source}: ${row.count} pending`));
      const capabilities = section.locator("details").filter({has:page.getByText("External and host capability register",{exact:true})});
      await capabilities.locator("summary").click();
      for (const row of inventory.capabilities)
        assert.ok((await capabilities.innerText()).includes(row.gap), `${row.name}: evidence gap`);
      for (const text of inventory.coverageGaps) assert.ok((await section.innerText()).includes(text));
      if (textScale !== 1) await section.evaluate((el, scale) => {
        const styles = [...el.querySelectorAll("*")].map(node => ({node,size:parseFloat(getComputedStyle(node).fontSize)}));
        for (const {node,size} of styles) node.style.fontSize = `${size*scale}px`;
      },textScale);
      assert.equal(await section.evaluate(el => el.scrollWidth > el.clientWidth+1),false,"No inventory overflow");
      const clipped = await section.evaluate(el => {
        const failures=[];
        for (const node of el.querySelectorAll("p,dd,dt,li,summary,h4,h5,a")) {
          if (!node.getClientRects().length) continue;
          const rect=node.getBoundingClientRect();
          if (rect.left < -1 || rect.right > innerWidth+1) failures.push(node.textContent.slice(0,50));
        }
        return failures;
      });
      assert.deepEqual(clipped,[],"Inventory text remains inside the viewport");
      if (width === 1280) {
        if (isolated) {
          await mkdir("generated-artifacts/wls-inventory",{recursive:true});
          await section.scrollIntoViewIfNeeded();
          await page.evaluate(() => scrollTo(0,0));
          await page.screenshot({path:"generated-artifacts/wls-inventory/review.png"});
        }
        for (const [href,source] of [
          ["/wls-capability-trust-inventory.md","docs/wls-capability-trust-inventory.md"],
          ["/wls-capability-census.json","shared/wls-capability-census.json"]
        ]) {
          const downloaded=page.waitForEvent("download");
          await section.locator(`a[href="${href}"]`).click();
          const download=await downloaded;
          assert.equal(await download.failure(),null);
          const bytes=await readFile(await download.path());
          assert.deepEqual(bytes,await readFile(source),"Served inventory matches reviewed source");
          if (href.endsWith(".json"))
            assert.equal(createHash("sha256").update(bytes).digest("hex"),metadata.censusSha256);
        }
      }
      assert.deepEqual(errors,[],"No uncaught browser errors");
      assert.deepEqual(mutations,[],"Public disclosure check must not write data");
      if (isolated) assert.deepEqual(apiRequests,[],"Isolated disclosure must not call application APIs");
      console.log(`PASS public inventory: ${width}px, ${textScale}x text; details, gaps, keyboard access and overflow`);
    } finally { await context.close(); }
  }
} finally { await browser.close(); await fixture?.close(); }
